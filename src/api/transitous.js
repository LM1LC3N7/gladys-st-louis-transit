// -----------------------------------------------------------------------------
// Transitous (https://transitous.org): the keyless half of the integration.
//
// Transitous is a free, community-run public transport routing service (MOTIS)
// that loads the operator's timetable among a thousand others, with the same
// trip ids. It needs no key, and it answers what the stop table
// (src/api/stops.js) cannot: which routes call at a stop, which way they go,
// and when the next ones are due. The real-time feed only holds the trips that
// have already left their terminus: the board of a stop is completed with this
// timetable (src/api/board.js). The light rail, which the feed leaves out, has
// nothing else.
//
// Its usage policy (https://transitous.org/api/) asks for a User-Agent naming
// the application and a contact (src/api/http.js sends it), for open-source,
// non-commercial use only, and to stay light: only the stops asked about are
// read, one request each, kept half an hour; a timetable does not move.
//
// Transitous ids are the GTFS ids prefixed with the feed (NETWORK.transitousPrefix).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { readBodyJson, request, SourcePausedError } from './http.js';
import { NETWORK } from '../network.js';
import { labelOfRoute, noteRouteId } from './routeTable.js';
import { routeLabel, stopByCode } from './stops.js';

const logger = createLogger({ name: 'transitous' });

export const TRANSITOUS_API_URL = 'https://api.transitous.org/api';

/** How many departures a timetable holds: hours of the busiest stops. */
export const TIMETABLE_COUNT = 100;
/** A timetable is read again after this. */
export const TIMETABLE_REFRESH_MS = 30 * 60_000;
/** One that is running out is read again sooner, and so is a failed one (`retryAfter`). */
export const TIMETABLE_RETRY_MS = 5 * 60_000;
/** While Transitous does not answer, a timetable older than this is dropped. */
export const TIMETABLE_MAX_MS = 6 * 60 * 60_000;
/** Where the routes of a stop go is asked again after a day. */
export const DESCRIPTION_MAX_MS = 24 * 60 * 60_000;
/** Fewer departures left than this: running out. */
export const FEW_DEPARTURES = 10;

// Only the stop itself: Transitous would otherwise answer for the stops around
// it too (the other bays of a transit center), which would fill the answer.
const STOP_RADIUS_METERS = 5;

/** Error of the Transitous API, with the explanation the user can read. */
export class TransitousError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, paused?: boolean }} [details] `paused`: nothing was
   *   sent, Transitous is left alone after a failure (src/api/http.js)
   */
  constructor(message, { status, paused = false } = {}) {
    super(message);
    this.name = 'TransitousError';
    this.status = status;
    this.paused = paused;
    this.userMessage = {
      en: 'The timetable service (Transitous) is not answering right now: a later refresh will try again.',
      fr: 'Le service d’horaires (Transitous) ne répond pas pour l’instant : un prochain rafraîchissement réessaiera.',
    };
  }
}

/** The departures of one stop as Transitous lists them, from now on. */
async function getStopTimes(id) {
  const query =
    `stopId=${encodeURIComponent(NETWORK.transitousPrefix + id)}&n=${TIMETABLE_COUNT}` +
    `&radius=${STOP_RADIUS_METERS}&exactRadius=true`;
  let response;
  try {
    response = await request(`${TRANSITOUS_API_URL}/v5/stoptimes?${query}`, {
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const paused = err instanceof SourcePausedError;
    throw new TransitousError(`${paused ? '' : 'Transitous unreachable: '}${err.message}`, {
      paused,
    });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new TransitousError(`Transitous answered HTTP ${response.status}`, {
      status: response.status,
    });
  }
  let payload;
  try {
    payload = await readBodyJson(response);
  } catch (err) {
    throw new TransitousError(`Transitous answered something unreadable: ${err.message}`);
  }
  // An answer of another shape is no empty timetable.
  if (!Array.isArray(payload?.stopTimes)) {
    throw new TransitousError('Transitous answered without a list of departures');
  }
  return payload.stopTimes;
}

/**
 * The GTFS id behind a Transitous id: `ca-bc-TransLink_6637` → `6637`. Trip
 * ids carry a date before the prefix (`20261011_04:31_ca-bc-TransLink_1551`).
 * @param {unknown} transitousId
 */
export function gtfsId(transitousId) {
  const value = String(transitousId ?? '');
  const at = value.lastIndexOf(NETWORK.transitousPrefix);
  return at === -1 ? value : value.slice(at + NETWORK.transitousPrefix.length);
}

/**
 * The day of service of a Transitous trip id (`20261230_24:22_…_3429033` →
 * `20261230`, the trip leaves at 00:22 on the 31st), written as the real-time
 * feed writes its `start_date`. Undefined when the id carries none.
 * @param {unknown} transitousId
 */
export function serviceDate(transitousId) {
  return /^(\d{8})_/.exec(String(transitousId ?? ''))?.[1];
}

/**
 * The label of the route of a Transitous stop time: the one of the route
 * tables for its route_id, else the label the tables would give to the names
 * Transitous carries ("MLR" is the Red Line). A route_id no table knows is
 * told to the route table: the agency has probably changed its service.
 * @param {object} entry
 * @returns {string} empty when nothing names the route
 */
function entryRoute(entry) {
  const routeId = gtfsId(entry.routeId);
  noteRouteId(routeId);
  const names = {
    route_short_name: String(entry.routeShortName || entry.displayName || '').trim(),
    route_long_name: String(entry.routeLongName ?? '').trim(),
    route_id: '',
  };
  return routeLabel(routeId) ?? labelOfRoute(names).slice(0, MAX_ROUTE);
}

/**
 * A headsign without the route it repeats: TransLink writes "3 Main/To Marine
 * Dr Station" and "Canada Line To YVR-Airport", which a board already showing
 * the route reads as "Main/To Marine Dr Station" and "YVR-Airport"; the TTC
 * "Line 1 (Yonge-University) towards Finch Station", read as "Finch Station".
 * @param {string} headsign
 * @param {string} route
 */
export function tidyHeadsign(headsign, route) {
  // A headsign is a few words: the cap keeps the regexes below linear on a
  // hostile one (80 000 spaces).
  let value = String(headsign ?? '')
    .trim()
    .slice(0, MAX_HEADSIGN);
  const prefix = `${route} `;
  if (route && value.toLowerCase().startsWith(prefix.toLowerCase())) {
    value = value.slice(prefix.length);
  }
  // OC Transpo writes both languages, "Hospital ~ Hôpital": the "~" would
  // read as the scheduled-time mark of the boards.
  value = value.replace(/\s+~\s+/g, ' / ');
  // The TTC writes the direction, the route and its name before the
  // destination: "East - 114 Queens Quay East towards Carlaw".
  const towards = /\btowards\s+(.+)$/i.exec(value);
  if (towards) value = towards[1];
  // Calgary Transit writes its headsigns in capitals, "RICHMOND RD SW": they
  // read better as "Richmond Rd SW" (the city quadrants stay in capitals).
  // Opt-in: elsewhere a headsign in capitals is an acronym, "UBC".
  if (NETWORK.titleCaseHeadsigns && !/[a-z]/.test(value)) {
    value = value
      .toLowerCase()
      .replace(/(^|[\s/(-])\p{L}/gu, (letter) => letter.toUpperCase())
      .replace(/\b(Nw|Ne|Sw|Se)\b/g, (quadrant) => quadrant.toUpperCase());
  }
  value = value.replace(/^to\s+/i, '').trim();
  // A network may write its headsigns its own way (MiWay, a sister: "N
  // Bristol To Meadowvale", read "Meadowvale (N)"); St. Louis writes the
  // route name first and everything in capitals.
  if (NETWORK.tidyHeadsign) value = NETWORK.tidyHeadsign(value);
  return value || String(headsign ?? '').trim();
}

/** The longest headsign read; the rest is cut. */
const MAX_HEADSIGN = 200;
/** The longest route name read. */
const MAX_ROUTE = 40;

/**
 * @typedef {{ tripId: string, date: string | undefined, route: string, headsign: string,
 *   scheduled: number, cancelled: boolean }} ScheduledDeparture
 *   `date` is the day of service, `scheduled` POSIX seconds
 */

/**
 * One scheduled departure, or null for an entry that is none.
 * @param {object} entry
 * @returns {ScheduledDeparture | null}
 */
function readEntry(entry) {
  const { place } = entry;
  // A terminus: the trip ends here, nobody boards it.
  if (place.pickupType === 'NOT_ALLOWED') return null;
  const at = Date.parse(place.scheduledDeparture ?? place.departure);
  if (!Number.isFinite(at)) return null;
  const route = entryRoute(entry);
  return {
    tripId: gtfsId(entry.tripId),
    date: serviceDate(entry.tripId),
    route,
    headsign: tidyHeadsign(entry.headsign, route),
    scheduled: Math.floor(at / 1000),
    cancelled: entry.cancelled === true || entry.tripCancelled === true || place.cancelled === true,
  };
}

/** The timetable of a stop: `full` when there is more after its last departure. */
async function readTimetable(stop) {
  const ids = new Set(stop.ids);
  const lists = await Promise.all(stop.query.map((id) => getStopTimes(id)));
  const entries = lists.flat();
  // Transitous answers for a place: the sign of bay 2 is not the sign of bay 1.
  const own = entries.filter((entry) => ids.has(gtfsId(entry?.place?.stopId)));
  if (entries.length > 0 && own.length === 0) {
    throw new TransitousError(`Transitous answered for another stop than ${stop.code}`);
  }
  return {
    full: lists.some((list) => list.length >= TIMETABLE_COUNT),
    departures: own
      .map(readEntry)
      .filter(Boolean)
      .sort((a, b) => a.scheduled - b.scheduled),
  };
}

/**
 * What a stop is, out of its timetable: its routes with their directions, and
 * the trips, which name the route and the direction of a real-time prediction.
 * @param {import('./stops.js').Stop} stop
 * @param {ScheduledDeparture[]} departures
 */
function describe(stop, departures) {
  // A route may call in both directions at a terminus or on a loop: keep
  // every direction, in order of appearance.
  const byRoute = new Map();
  const trips = new Map();
  for (const { tripId, route, headsign } of departures) {
    trips.set(tripId, { route, headsign });
    if (!route) continue;
    const headsigns = byRoute.get(route) ?? [];
    if (headsign && !headsigns.includes(headsign)) headsigns.push(headsign);
    byRoute.set(route, headsigns);
  }
  const routes = [...byRoute]
    .map(([route, headsigns]) => ({ route, headsigns }))
    .sort((a, b) => a.route.localeCompare(b.route, 'en', { numeric: true }));
  return { code: stop.code, name: stop.name, routes, trips };
}

/**
 * The timetables read, per stop code. `at` (the last good read) and `attempt`
 * (the last read) are on the monotonic clock; `failures` counts the reads refused
 * in a row, not those the pause held back.
 * @type {Map<string, { at: number, attempt: number, departures: ScheduledDeparture[] | null,
 *   full: boolean, failures: number, description: object | null, error: Error | null,
 *   pending: Promise<void> | null }>}
 */
const timetables = new Map();

/** Forget every timetable (tests). */
export function clearTransitousCache() {
  timetables.clear();
}

/** Whether a timetable still says what comes next. */
function usable(entry, nowSeconds, mono) {
  if (!entry.departures) return false;
  const age = mono - entry.at;
  if (age < 0 || age >= TIMETABLE_MAX_MS) return false;
  // Read empty: a stop nothing serves. Run out: unknown, not "no departure".
  return entry.departures.length === 0 || entry.departures.at(-1).scheduled >= nowSeconds;
}

/**
 * How long a stop waits after a read that failed. All the stops share the pause of
 * Transitous (src/api/http.js), so one refused each time must not use up every end
 * of it: it waits 5, 10, 20 then 30 minutes, when a read the pause held back is made
 * as soon as it ends.
 * @param {{ error: TransitousError, failures: number }} entry
 */
function retryAfter({ error, failures }) {
  if (error.paused) return 0;
  // A stop Transitous does not know will not be there in five minutes.
  if (error.status === 404) return TIMETABLE_REFRESH_MS;
  // `due` caps it at half an hour, as for any timetable.
  return TIMETABLE_RETRY_MS * 2 ** (failures - 1);
}

/**
 * Whether a stop leaves the end of a pause to another one. Whoever asks first pauses
 * Transitous again when it is refused, for longer each time: the stops always
 * refused, first in the list, would keep the others waiting for hours. The one
 * refused the least goes first.
 * @param {{ failures: number }} entry
 * @param {number} mono
 */
function letsOthersGo(entry, mono) {
  return [...timetables.values()].some(
    ({ error, failures, attempt }) =>
      error?.paused && failures < entry.failures && mono - attempt < TIMETABLE_REFRESH_MS,
  );
}

/** Whether a timetable is to be read (again) now. */
function due(entry, nowSeconds, mono) {
  if (letsOthersGo(entry, mono)) return false;
  const sinceAttempt = mono - entry.attempt;
  // Monotonic age; a negative one is stale.
  if (sinceAttempt < 0 || sinceAttempt >= TIMETABLE_REFRESH_MS) return true;
  if (entry.error) return sinceAttempt >= retryAfter(entry);
  if (sinceAttempt < TIMETABLE_RETRY_MS) return false;
  if (!usable(entry, nowSeconds, mono)) return true;
  const left = entry.departures.filter((next) => next.scheduled >= nowSeconds).length;
  return entry.full && left < FEW_DEPARTURES;
}

/**
 * The scheduled departures of a stop, soonest first, read again when due. A
 * timetable that still says what comes next is given at once, its refresh
 * going on behind; a failed refresh leaves it in place (`failing`).
 *
 * @param {string} code the stop code of the sign
 * @param {{ mono?: number, now?: number }} [options] `mono` ages the cache
 *   (monotonic clock), `now` is the wall clock, in ms
 * @returns {Promise<{ departures: ScheduledDeparture[], failing: boolean }>}
 * @throws {TransitousError} when nothing is known of what comes next
 */
export async function timetableOf(code, { mono = performance.now(), now = Date.now() } = {}) {
  const stop = stopByCode(code);
  if (!stop) throw new TransitousError(`Stop ${code} is not in the stop table`);
  const nowSeconds = Math.floor(now / 1000);
  let entry = timetables.get(stop.code);
  if (!entry) {
    // The stops nobody asks about any more (a search, a deleted device).
    for (const [other, { attempt }] of timetables) {
      if (mono - attempt >= DESCRIPTION_MAX_MS) timetables.delete(other);
    }
    entry = {
      at: mono,
      attempt: -Infinity,
      departures: null,
      full: false,
      failures: 0,
      description: null,
      error: null,
      pending: null,
    };
    timetables.set(stop.code, entry);
  }
  if (!entry.pending && due(entry, nowSeconds, mono)) {
    entry.attempt = mono;
    entry.pending = readTimetable(stop)
      .then(({ departures, full }) => {
        Object.assign(entry, { at: mono, departures, full, error: null, failures: 0 });
        entry.description = describe(stop, departures);
      })
      .catch((err) => {
        entry.error = err;
        if (!err.paused) entry.failures += 1;
        // A read held back by the pause is tried again at every refresh: not a line each.
        logger[err.paused ? 'debug' : 'warn'](
          `Timetable of stop ${stop.code} not read: ${err.message}`,
        );
      })
      .finally(() => {
        entry.pending = null;
      });
  }
  if (entry.pending && !usable(entry, nowSeconds, mono)) await entry.pending;
  if (usable(entry, nowSeconds, mono)) {
    return { departures: entry.departures, failing: entry.error !== null };
  }
  throw entry.error ?? new TransitousError(`The timetable of stop ${stop.code} has run out`);
}

/**
 * The routes calling at a stop, each with its direction — what tells
 * "Davie St @ Bidwell St (6 → Downtown)" from the stop across the street.
 * `null` when Transitous cannot answer and never did (the caller falls back on
 * the stop name).
 *
 * @param {string} code
 * @param {{ mono?: number, now?: number }} [options]
 * @returns {Promise<{ code: string, name: string,
 *   routes: { route: string, headsigns: string[] }[],
 *   trips: Map<string, { route: string, headsign: string }> } | null>}
 */
export async function describeStop(code, options) {
  // A stop only suggested or searched is not read every half hour.
  const { at, description } = timetables.get(stopByCode(code)?.code) ?? {};
  const age = (options?.mono ?? performance.now()) - at;
  if (description && age >= 0 && age < DESCRIPTION_MAX_MS) return description;
  try {
    await timetableOf(code, options);
  } catch (err) {
    logger.debug(`Stop ${code} could not be described: ${err.message}`);
  }
  return knownStop(code);
}

/** The description already known for a stop, without any request. */
export function knownStop(code) {
  return timetables.get(stopByCode(code)?.code)?.description ?? null;
}

/**
 * "6 → Downtown, 50 → Waterfront": the routes of a stop with their directions.
 * @param {{ routes: { route: string, headsigns: string[] }[] } | null} description
 */
export function formatRoutes(description) {
  return (description?.routes ?? [])
    .map(({ route, headsigns }) =>
      headsigns?.length ? `${route} → ${headsigns.join('/')}` : route,
    )
    .join(', ');
}
