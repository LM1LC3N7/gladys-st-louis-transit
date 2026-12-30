// -----------------------------------------------------------------------------
// The status of the rapid transit lines, from the operator's GTFS-Realtime
// service alerts (read with the user's key), or from its own alerts API
// translated to the same shape (`NETWORK.realtime.lineAlerts`).
//
// A service alerts feed lists what is wrong, not what is fine: a line no
// active alert names runs normally. An alert counts for a line when one of its
// informed entities names one of the line's routes. The alerts of St. Louis
// carry no effect and no severity, and name the stops as well as the routes:
// they are read as notices, unless their words say that the trains do not run
// now (`NETWORK.realtime.readAlert`). In doubt, a notice: neither "disrupted"
// nor "normal" is said without being sure. An alert about an elevator or an
// escalator is left out: the trains run. An alert that names no route but
// speaks of the light rail, or names one of its stations, is an alert of both
// lines. An alert whose words name one line only never disrupts the other.
//
// The effect is still read, should the agency fill it one day: no service,
// reduced service and significant delays are a disruption; a detour, a
// modified service or any other effect is a notice worth showing.
//
// The agency renumbers its route_ids at every service change: a line is named
// by its route label ("Red Line"), which the route table turns the alert's
// route_id into. An active alert naming a route_id that no table knows may be
// about any line: the lines it does not otherwise mark are then `unknown`,
// never `normal`.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import {
  FUTURE_TOLERANCE_SECONDS,
  RealtimeApiError,
  readFeed,
  readJson,
  UNKNOWN_ROUTES_MESSAGE,
} from './realtime.js';
import {
  ALERT_EFFECT,
  ALERT_SEVERITY,
  decodeAlerts,
  decodeAlertsJson,
  GtfsRealtimeDecodeError,
} from './gtfsRealtime.js';
import { NETWORK } from '../network.js';
import { normalizeRoute, routeLabel, stopByCode } from './stops.js';
import { noteRouteId } from './routeTable.js';

// An alerts feed whose header is older than this says nothing about now.
export const STALE_ALERTS_SECONDS = 10 * 60;

const logger = createLogger({ name: 'lines' });

let unresolvedReported = false;

/** The lines of the device, from src/network.js. Never rename an id. */
export const LINES = NETWORK.lines;

/** What a line can be doing, from the integration's point of view. */
export const LINE_STATUS = {
  NORMAL: 'normal',
  DISRUPTED: 'disrupted',
  NOTICE: 'notice',
  UNKNOWN: 'unknown',
};

const DISRUPTING_EFFECTS = new Set([
  ALERT_EFFECT.NO_SERVICE,
  ALERT_EFFECT.REDUCED_SERVICE,
  ALERT_EFFECT.SIGNIFICANT_DELAYS,
]);

/**
 * The text of a translated field, in the wanted language, else in English,
 * else in any language at all (a feed may leave the language unset).
 *
 * @param {{ language?: string, text?: string }[] | undefined} texts
 * @param {string} language
 * @returns {string}
 */
export function pickText(texts, language) {
  const list = Array.isArray(texts) ? texts : [];
  const byLanguage = (lang) =>
    list.find((entry) => entry?.language?.toLowerCase().startsWith(lang) && entry.text)?.text;
  return String(
    byLanguage(language) ?? byLanguage('en') ?? list.find((entry) => entry?.text)?.text ?? '',
  ).trim();
}

/**
 * Whether an alert applies now. A missing bound is open, and no period at all
 * means "until removed from the feed".
 * @param {{ activePeriods?: { start?: number, end?: number }[] }} alert
 * @param {number} nowSeconds
 */
export function isActive(alert, nowSeconds) {
  const periods = alert?.activePeriods ?? [];
  if (periods.length === 0) return true;
  return periods.some(
    (period) =>
      (!period.start || period.start <= nowSeconds) && (!period.end || period.end >= nowSeconds),
  );
}

/**
 * The status an alert describes.
 * @param {{ effect?: number, severity?: number }} alert
 * @returns {string} a LINE_STATUS value
 */
export function classifyAlert(alert) {
  if (DISRUPTING_EFFECTS.has(alert?.effect) || alert?.severity === ALERT_SEVERITY.SEVERE) {
    return LINE_STATUS.DISRUPTED;
  }
  return LINE_STATUS.NOTICE;
}

// The worst status wins when a line has several alerts.
const SEVERITY = {
  [LINE_STATUS.UNKNOWN]: 0,
  [LINE_STATUS.NORMAL]: 1,
  [LINE_STATUS.NOTICE]: 2,
  [LINE_STATUS.DISRUPTED]: 3,
};

/** The longest message published for a line. */
export const MAX_MESSAGE = 500;

/**
 * A message cut cleanly at a word within the limit, with an ellipsis.
 * @param {string} text
 * @param {number} [max]
 */
export function boundMessage(text, max = MAX_MESSAGE) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** What stands between two messages of one line. */
const SEPARATOR = ' · ';

/**
 * The messages of a line as one text: each gets its share of the limit, so a
 * long one does not hide the next.
 * @param {string[]} messages
 * @param {number} [max]
 */
export function joinMessages(messages, max = MAX_MESSAGE) {
  // Shortest first: what a short one leaves goes to the longer ones.
  let left = max - SEPARATOR.length * (messages.length - 1);
  const shares = new Map();
  [...messages]
    .sort((a, b) => a.length - b.length)
    .forEach((message, index) => {
      const share = Math.floor(left / (messages.length - index));
      shares.set(message, boundMessage(message, share));
      left -= shares.get(message).length;
    });
  return boundMessage(messages.map((message) => shares.get(message)).join(SEPARATOR), max);
}

/**
 * The title and the description of an alert as one text: the title alone often
 * leaves out what matters ("Single-Track", when a line stops half way).
 * @param {{ headerText?: object[], descriptionText?: object[] }} alert
 * @param {string} language
 */
function messageOf(alert, language) {
  const title = pickText(alert.headerText, language);
  const description = pickText(alert.descriptionText, language);
  if (!title || description.startsWith(title)) return description;
  if (!description) return title;
  return `${title}${/[.!?:]$/.test(title) ? ' ' : '. '}${description}`;
}

/**
 * The status of every line out of a decoded alerts feed.
 *
 * @param {{ timestamp?: number, alerts: object[] }} feed
 * @param {{ language: string, now?: number }} options
 * @returns {{ timestamp: number | undefined,
 *   lines: { id: string, name: { en: string, fr: string }, status: string, message: string }[] }}
 */
export function parseAlerts(feed, { language, now = Date.now() }) {
  const nowSeconds = Math.floor(now / 1000);
  const lines = new Map(
    LINES.map((line) => [line.id, { ...line, status: LINE_STATUS.NORMAL, messages: [] }]),
  );
  const lineOfLabel = new Map(
    LINES.flatMap((line) => line.routes.map((route) => [normalizeRoute(route), line.id])),
  );
  let unresolved = false;
  const lineOfRoute = (routeId) => {
    const label = routeLabel(routeId);
    if (label === null) {
      unresolved = true;
      noteRouteId(routeId);
      return undefined;
    }
    return lineOfLabel.get(normalizeRoute(label));
  };
  const { readAlert, namesLines, linesIn } = NETWORK.realtime;

  for (const alert of feed?.alerts ?? []) {
    if (alert.effect === ALERT_EFFECT.ACCESSIBILITY_ISSUE) continue;
    if (alert.effect === ALERT_EFFECT.NO_EFFECT) continue;
    if (!isActive(alert, nowSeconds)) continue;
    const entities = (alert.informedEntities ?? []).filter((entity) => entity.routeId);
    const lineIds = (list) =>
      new Set(list.map((entity) => lineOfRoute(entity.routeId)).filter(Boolean));
    const affected = lineIds(entities.filter((entity) => !entity.stopId));
    const noticed = lineIds(entities.filter((entity) => entity.stopId));
    // The words are read in English, the language of the feed, whatever the
    // language of the user.
    const title = pickText(alert.headerText, 'en') || pickText(alert.descriptionText, 'en');
    // An alert that names no route: about both lines when it speaks of them, or
    // names one of their stations.
    const text = [alert.rawTitle, title, pickText(alert.descriptionText, 'en')].join(' ');
    const station = (alert.informedEntities ?? []).some(
      (entity) => entity.stopId && stopByCode(entity.stopId)?.scheduleOnly,
    );
    const speaksOfLines = namesLines?.(text) === true;
    if (entities.length === 0 && (speaksOfLines || station)) {
      for (const line of LINES) noticed.add(line.id);
    }
    if (affected.size === 0 && noticed.size === 0) continue;
    let said = readAlert?.(title, now);
    let words = [alert.rawTitle, title].join(' ');
    if (said === 'elevator') {
      // Its description may still say that the trains are affected.
      const description = pickText(alert.descriptionText, 'en');
      said = readAlert(`${title}. ${description}`, now);
      words = `${words} ${description}`;
    }
    if (said === 'elevator') continue;
    const message = messageOf(alert, language);
    // A line is disrupted by words that may be about it: not by those naming
    // the other line only, nor by a station's alert that names no line at all.
    const named = linesIn?.(words) ?? [];
    const stopped = (id) =>
      said === 'stopped' &&
      (named.length === 0 || named.includes(id)) &&
      (entities.length > 0 || speaksOfLines);
    const touched = [
      ...[...affected].map((id) => [
        id,
        stopped(id) ? LINE_STATUS.DISRUPTED : classifyAlert(alert),
      ]),
      ...[...noticed].map((id) => [id, stopped(id) ? LINE_STATUS.DISRUPTED : LINE_STATUS.NOTICE]),
    ];
    for (const [id, status] of touched) {
      const line = lines.get(id);
      if (SEVERITY[status] > SEVERITY[line.status]) line.status = status;
      if (message && !line.messages.some((entry) => entry.text === message)) {
        line.messages.push({ status, text: message });
      }
    }
  }

  // Said once, not at every read, until the route is known again.
  if (unresolved && !unresolvedReported) {
    logger.warn('An alert names a route the route table does not know: the line status is unknown');
  }
  unresolvedReported = unresolved;
  const result = [...lines.values()].map(({ messages, routes: _routes, ...line }) => {
    if (unresolved && line.status === LINE_STATUS.NORMAL) {
      const cause = UNKNOWN_ROUTES_MESSAGE[language] ?? UNKNOWN_ROUTES_MESSAGE.en;
      return { ...line, status: LINE_STATUS.UNKNOWN, message: cause };
    }
    return {
      ...line,
      // The message shown is the one of the status retained.
      message: joinMessages(
        messages.filter((entry) => entry.status === line.status).map((entry) => entry.text),
      ),
    };
  });
  return { timestamp: feed?.timestamp, lines: result };
}

/**
 * Every line unknown, with the cause as its message (none by default).
 * @param {string} [message]
 */
export function unknownLines(message = '') {
  return LINES.map(({ routes: _routes, ...line }) => ({
    ...line,
    status: LINE_STATUS.UNKNOWN,
    message,
  }));
}

/**
 * Reads in a row whose alerts header could not be trusted (old, or ahead of
 * now) after which the read fails: the outage of src/devices/outage.js then
 * says it in the status line. Before, the lines show "Unknown" with the cause
 * as their message.
 */
export const UNTRUSTED_HEADER_READS = 3;
let untrustedHeaderReads = 0;

/** Forget the untrusted headers counted (configuration change, tests). */
export function clearLineStatusMemory() {
  untrustedHeaderReads = 0;
  unresolvedReported = false;
}

/**
 * Why a header is not trusted, in both languages.
 * @param {'stale' | 'ahead'} cause
 * @param {number} minutes
 */
function headerMessage(cause, minutes) {
  return cause === 'stale'
    ? {
        en: `The ${NETWORK.operator} alerts feed has not been updated for ${minutes} min: line status unknown.`,
        fr: `Le flux des alertes de ${NETWORK.operator} n’est plus mis à jour depuis ${minutes} min : état des lignes inconnu.`,
      }
    : {
        en: `The ${NETWORK.operator} alerts feed is dated ${minutes} min in the future: line status unknown.`,
        fr: `Le flux des alertes de ${NETWORK.operator} est daté de ${minutes} min dans le futur : état des lignes inconnu.`,
      };
}

/**
 * Every line unknown because of the header, or, after
 * UNTRUSTED_HEADER_READS reads in a row, a failed read.
 * @param {'stale' | 'ahead'} cause
 * @param {number} seconds how far from now the header is
 * @param {number} timestamp
 * @param {string} language
 */
function untrustedHeader(cause, seconds, timestamp, language) {
  const minutes = Math.round(seconds / 60);
  const userMessage = headerMessage(cause, minutes);
  logger.warn(userMessage.en);
  untrustedHeaderReads += 1;
  if (untrustedHeaderReads >= UNTRUSTED_HEADER_READS) {
    throw new RealtimeApiError(`${NETWORK.operator} alerts header ${cause} by ${minutes} min`, {
      userMessage,
    });
  }
  return { timestamp, lines: unknownLines(userMessage[language] ?? userMessage.en) };
}

/**
 * Decode a GTFS-Realtime alerts feed, refusing one that cannot be told from
 * "no alert": an empty body, or no header timestamp (the real feed without
 * any alert still carries its header, 15 bytes). Publishing those as
 * "Normal" would fire a false "restored" scene event.
 * @param {Uint8Array} buffer
 */
export function readAlertsFeed(buffer) {
  if (!buffer || buffer.length === 0) throw new GtfsRealtimeDecodeError('empty alerts feed');
  // A sister (London) serves its fresh alerts as JSON: same checks after.
  const feed =
    NETWORK.realtime?.alertsFormat === 'json' ? decodeAlertsJson(buffer) : decodeAlerts(buffer);
  if (!Number.isInteger(feed.timestamp) || feed.timestamp <= 0) {
    throw new GtfsRealtimeDecodeError('alerts feed without a header timestamp');
  }
  return feed;
}

/**
 * Read the current status of the lines.
 *
 * @param {ReturnType<import('../config.js').normalizeConfig>} config
 * @param {{ now?: number }} [options]
 */
export async function fetchLineStatus(config, { now = Date.now() } = {}) {
  // An operator whose GTFS-Realtime alerts cannot tell the lines apart (the
  // TTC) has its own alerts read and translated by src/network.js.
  const { lineAlerts } = NETWORK.realtime;
  const feed = lineAlerts
    ? lineAlerts.parse(await readJson(config, lineAlerts.url, 'Alerts'))
    : readAlertsFeed(
        await readFeed(
          config,
          NETWORK.realtime.alertsUrl,
          'Alerts',
          NETWORK.realtime.alertsFormat === 'json' ? 'application/json, */*;q=0.8' : undefined,
        ),
      );
  // A feed whose header is old says nothing about now: an alert removed
  // since, or one added, would not show. Every line is unknown, never normal.
  const nowSeconds = Math.floor(now / 1000);
  // A header dated in the future (beyond the clock tolerance) is as untrustworthy.
  const age = nowSeconds - feed.timestamp;
  if (!lineAlerts && age > STALE_ALERTS_SECONDS) {
    return untrustedHeader('stale', age, feed.timestamp, config.language);
  }
  if (!lineAlerts && age < -FUTURE_TOLERANCE_SECONDS) {
    return untrustedHeader('ahead', -age, feed.timestamp, config.language);
  }
  untrustedHeaderReads = 0;
  // Calgary Transit writes the effect and the title of its alerts in HTML.
  const { tidyAlerts } = NETWORK.realtime;
  const status = parseAlerts(tidyAlerts ? tidyAlerts(feed) : feed, {
    language: config.language,
    now,
  });
  logger.debug(`Lines: ${status.lines.map((line) => `${line.id}=${line.status}`).join(', ')}`);
  return status;
}
