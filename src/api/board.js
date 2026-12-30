// -----------------------------------------------------------------------------
// The board of a stop: the real-time feed, completed with the timetable.
//
// The TripUpdates only hold the trips that have already left their terminus
// (2026-12-30: 124 trips running, none due to start later). Read alone, they
// say "no departure" at one stop out of five where a bus is due within 15
// minutes. So the timetable of the stop (src/api/transitous.js, the same trip
// ids) adds the trips the feed does not know, marked as scheduled.
//
// One bus, one departure. A scheduled departure is left out when:
//   - the feed gives its run (same trip_id, same day of service) at this stop:
//     the prediction shows, or the stop is skipped;
//   - the feed cancels the run: a cancelled trip never comes back as planned;
//   - the feed follows the run without this stop, although the first stop it
//     lists comes later in the timetable: the bus has gone by, early (for a feed
//     that drops the stops already served; this one keeps most of them, with
//     their past times, and the first rule applies);
//   - the feed predicts, for a trip_id the timetable does not have, the same
//     route planned at the same minute (the two sources a version apart).
// The day of service counts: a trip_id is the same every day, and today's
// cancelled run says nothing of tomorrow's. A prediction whose route AND trip
// are unknown on both sides cannot be paired safely: both lines stay.
//
// What is not known is said: without a timetable the tracked buses show with a
// note, and an empty board is an error, never "no departure".
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { stopPlatformId } from '../config.js';
import { STOP_SCHEDULE_RELATIONSHIP } from './gtfsRealtime.js';
import {
  boardFromFeed,
  BOARD_MINUTES,
  DEPARTED_GRACE_SECONDS,
  fetchFeed,
  RealtimeApiError,
  sameDay,
  UNKNOWN_ROUTES_MESSAGE,
} from './realtime.js';
import { normalizeRoute, stopByCode } from './stops.js';
import { FEW_DEPARTURES, timetableOf } from './transitous.js';

const logger = createLogger({ name: 'board' });

/**
 * Why a list may miss some departures (a widget caption: 80 characters), and
 * what to say when it is empty.
 */
export const TIMETABLE_MISSING = {
  partial: {
    en: 'Incomplete list: the timetable (Transitous) is not answering.',
    fr: 'Liste incomplète : les horaires (Transitous) ne répondent pas.',
  },
  nothing: {
    en: 'The timetable service (Transitous) is not answering and no tracked vehicle is coming: departures unknown.',
    fr: 'Le service d’horaires (Transitous) ne répond pas et aucun véhicule suivi n’arrive : passages inconnus.',
  },
};

/** The same for departures whose route nobody names yet. */
export const ROUTES_MISSING = {
  partial: {
    en: 'Incomplete list: some route numbers are not known yet.',
    fr: 'Liste incomplète : des numéros de ligne ne sont pas encore connus.',
  },
  nothing: UNKNOWN_ROUTES_MESSAGE,
};

/** The feed of a stop the operator's real time leaves out. */
const NO_FEED = { stopTimes: [], runs: [] };

/** Two times of the same minute of a timetable. */
export const SAME_MINUTE_SECONDS = 60;

/**
 * The departures of the timetable that the feed does not give.
 *
 * @param {import('./transitous.js').ScheduledDeparture[]} timetable
 * @param {{ stopTimes: object[], runs: object[] }} feed
 * @param {object[]} tracked the departures of the feed (`boardFromFeed`)
 * @param {{ id: string, routes: string[] }} stop
 * @param {number} nowSeconds
 * @returns {{ departures: object[], unknownRoutes: number }}
 */
export function timetableDepartures(timetable, feed, tracked, stop, nowSeconds) {
  const ids = new Set(stopByCode(stop.id)?.ids ?? []);
  const here = feed.stopTimes.filter((stopTime) => ids.has(stopTime.stopId));
  const listed = new Set(timetable.map(({ tripId }) => tripId));
  const strangers = tracked.filter(({ tripId }) => !listed.has(tripId));

  const givenByFeed = ({ tripId, date, route, scheduled }) => {
    const runs = feed.runs.filter((run) => run.tripId === tripId && sameDay(run.startDate, date));
    if (runs.some((run) => run.cancelled)) return true;
    const calls = here.filter(
      (stopTime) => stopTime.tripId === tripId && sameDay(stopTime.startDate, date),
    );
    // A stop listed without any time (no data) leaves the timetable alone.
    if (calls.length > 0) {
      return calls.some(
        (call) =>
          call.departure?.time ||
          call.arrival?.time ||
          call.scheduleRelationship === STOP_SCHEDULE_RELATIONSHIP.SKIPPED,
      );
    }
    if (runs.some((run) => scheduled <= run.nextScheduled)) return true;
    return strangers.some(
      (departure) =>
        route !== '' &&
        departure.route === route &&
        Math.abs(departure.scheduled - scheduled) < SAME_MINUTE_SECONDS,
    );
  };

  let unknownRoutes = 0;
  const shown = new Set();
  const departures = [];
  for (const entry of timetable) {
    const { tripId, date, route, headsign, scheduled, cancelled } = entry;
    if (cancelled || scheduled < nowSeconds - DEPARTED_GRACE_SECONDS) continue;
    const minutes = Math.max(0, Math.floor((scheduled - nowSeconds) / 60));
    if (minutes >= BOARD_MINUTES || givenByFeed(entry)) continue;
    if (stop.routes.length > 0 && !route) {
      unknownRoutes += 1;
      continue;
    }
    if (stop.routes.length > 0 && !stop.routes.includes(normalizeRoute(route))) continue;
    // A trip calling twice at the stop (a loop) is one bus: its next call.
    const run = `${tripId}|${date}`;
    if (shown.has(run)) continue;
    shown.add(run);
    departures.push({
      route,
      headsign,
      tripId,
      date,
      scheduled,
      time: scheduled,
      minutes,
      gone: scheduled < nowSeconds,
      delaySeconds: 0,
      realtime: false,
    });
  }
  return { departures, unknownRoutes };
}

/**
 * The upcoming departures of one watched stop, soonest first, route filter
 * applied: tracked (`realtime: true`), else scheduled.
 *
 * @param {ReturnType<import('../config.js').normalizeConfig>} config
 * @param {{ id: string, routes: string[] }} stop
 * @param {{ source?: 'realtime' | 'schedule', now?: number, mono?: number,
 *   stops?: { id: string }[] }} [options]
 *   `source`: 'schedule' for a stop the feed leaves out (the light rail);
 *   `now` dates the countdowns (wall clock), `mono` ages the caches
 * @returns {Promise<{ departures: { route: string, headsign: string, tripId?: string,
 *   date?: string, scheduled: number, time: number, minutes: number, gone: boolean,
 *   delaySeconds?: number, realtime: boolean }[],
 *   incomplete: { en: string, fr: string } | null }>} `incomplete` says why the
 *   list may miss departures
 */
export async function fetchBoard(
  config,
  stop,
  { source = 'realtime', now = Date.now(), mono = performance.now(), stops } = {},
) {
  // Both at once; a timetable that fails does not fail the tracked buses.
  const timetableRead = timetableOf(stop.id, { now, mono }).catch((error) => ({ error }));
  const feed =
    source === 'schedule' ? NO_FEED : await fetchFeed(config, stop, { now, mono, stops });
  const timetable = await timetableRead;
  if (source === 'schedule' && timetable.error) throw timetable.error;

  const nowSeconds = Math.floor(now / 1000);
  const entries = timetable.departures ?? [];
  // After the timetable: it names the route of a trip the feed leaves bare.
  const tracked = boardFromFeed(feed, stop, nowSeconds);
  const planned = timetableDepartures(entries, feed, tracked.departures, stop, nowSeconds);
  const departures = [...tracked.departures, ...planned.departures].sort((a, b) => a.time - b.time);

  // A timetable not renewed any more is good while it still holds enough.
  const left = entries.filter(
    ({ route, scheduled }) =>
      scheduled >= nowSeconds &&
      (stop.routes.length === 0 || stop.routes.includes(normalizeRoute(route))),
  ).length;
  let missing = null;
  if (timetable.error || (timetable.failing && left < FEW_DEPARTURES)) missing = TIMETABLE_MISSING;
  else if (tracked.unknownRoutes + planned.unknownRoutes > 0) missing = ROUTES_MISSING;
  if (missing && departures.length === 0) {
    throw new RealtimeApiError(`Stop ${stopPlatformId(stop)}: ${missing.nothing.en}`, {
      userMessage: missing.nothing,
    });
  }
  logger.debug(
    `Stop ${stopPlatformId(stop)}: ${tracked.departures.length} tracked, ` +
      `${planned.departures.length} scheduled${missing ? ', incomplete' : ''}`,
  );
  return { departures, incomplete: missing?.partial ?? null };
}
