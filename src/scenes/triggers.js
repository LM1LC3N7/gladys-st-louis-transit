// -----------------------------------------------------------------------------
// Scene triggers (manifest `scene_triggers`, Gladys >= 5.1.0).
//
// A device feature is a state, and Gladys already knows how to start a scene
// on a state. A scene trigger is the other thing: an event, something that
// HAPPENED between two reads — a line just went down, the bus crossed the
// "5 minutes away" mark, the last bike of a station was taken. The core
// matches the event against the filters the scene author configured, and it
// only does equality and membership: every threshold is decided here, and
// travels as a plain value the scene can compare for equality.
//
// Events are computed from the consecutive reads of the same device, in the
// poll path (see `pollDevice` in src/devices/index.js):
//   - nothing fires on the first read after a start: there is no transition
//     without a previous value, and a container restart must not announce
//     that a line "just went back to normal";
//   - a value the feed did not send is not a transition either.
//
// The timetable of a stop knows no delay, and the feed only gives a bus once it
// has left its terminus: a late bus counts down to 0 as scheduled ("~"), goes
// away, and comes back tracked, 10 minutes away. So a scene waits, by default,
// for a vehicle tracked live; the timetable only counts for the scenes that ask
// for it (`tracking` field). The light rail is timetable only.
//
// A failed publication never fails the poll, which has already published its
// states. A departure Gladys refused is tried once more, at the next read; one
// whose answer was lost is not, for the scene may have run. Another event is lost.
// -----------------------------------------------------------------------------

import { createLogger, GladysApiError } from '@gladysassistant/integration-sdk';
import { DEVICE_TYPE as STOP_TYPE } from '../devices/stop.js';
import { DEVICE_TYPE as LINES_TYPE } from '../devices/lineStatus.js';
import { DEVICE_TYPE as BIKE_TYPE } from '../devices/bikeStation.js';
import { SAME_MINUTE_SECONDS } from '../api/board.js';
import { LINE_STATUS } from '../api/lines.js';
import { sameDay } from '../api/realtime.js';
import { shownRoute } from '../api/stops.js';

const logger = createLogger({ name: 'scenes' });

/** Keys of the `scene_triggers` declared in the manifest. Never rename one. */
export const SCENE_TRIGGERS = {
  DEPARTURE_APPROACHING: 'departure_approaching',
  LINE_STATUS_CHANGED: 'line_status_changed',
  BIKE_STATION_CHANGED: 'bike_station_changed',
};

/**
 * The "minutes before the departure" marks a scene can wait for. They are the
 * options of the `threshold` select of the manifest: test/manifest.test.js
 * keeps both lists identical.
 */
export const DEPARTURE_THRESHOLDS = [1, 2, 3, 5, 10, 15];

/**
 * Which departures a scene counts: the options of the `tracking` select of the
 * manifest. A trigger field cannot be a checkbox (the core refuses it), and the
 * core only compares for equality: a crossing is sent once per value it
 * answers to, and the field is required so that no scene matches both.
 */
export const TRACKING = { LIVE: 'live', ALL: 'all' };

/** How a time is known, for the messages a scene writes. */
export const TIMING_LABELS = {
  live: { en: 'tracked live', fr: 'suivi en direct' },
  scheduled: { en: 'scheduled, not tracked', fr: 'prévu, non suivi' },
};

/**
 * Whether a departure is tracked, for the scene variables: a yes/no a
 * condition compares, and the words a message shows.
 * @param {{ realtime: boolean } | undefined} departure
 * @param {string} [language]
 */
export function timingOf(departure, language = 'fr') {
  if (!departure) return { realtime: null, timing: '' };
  const label = departure.realtime ? TIMING_LABELS.live : TIMING_LABELS.scheduled;
  return { realtime: departure.realtime, timing: label[language] };
}

/** Values of the `event` field of the line trigger. */
export const LINE_EVENTS = {
  DISRUPTED: 'disrupted',
  RESTORED: 'restored',
  NOTICE: 'notice',
};

/** Values of the `event` field of the bike station trigger. */
export const BIKE_EVENTS = {
  NO_BIKE: 'no_bike',
  BIKES_BACK: 'bikes_back',
  NO_DOCK: 'no_dock',
  DOCKS_BACK: 'docks_back',
  OUT_OF_SERVICE: 'out_of_service',
  BACK_IN_SERVICE: 'back_in_service',
};

/** @type {Map<string, unknown>} previous reading (stops aside), per blueprint key. */
const previousReadings = new Map();

/**
 * @typedef {{ tripId: string, date?: string, route: string, scheduled: number,
 *   above: Set<number>, tracked: boolean, fired: Set<string>, refused: Set<string>,
 *   seenAt: number }} FollowedRun
 *   `above`: the marks the run was seen above; `tracked`: a vehicle was seen on
 *   it; `fired`: the events already sent; `refused`: those of the last read that
 *   Gladys did not take; `seenAt` on the monotonic clock
 */
/** @type {Map<string, Map<string, FollowedRun>>} per blueprint key, then run. */
const followedRuns = new Map();

/** A run not listed for this long is over: longer than the longest delay seen. */
const FORGET_RUN_MS = 3 * 60 * 60_000;

/**
 * Forget where one device stood: the next reading starts afresh (a stop in a long
 * outage, src/devices/outage.js). The events already sent are remembered: the
 * same bus is not announced twice.
 * @param {string} key the blueprint key
 */
export function forgetSceneReading(key) {
  previousReadings.delete(key);
  for (const run of followedRuns.get(key)?.values() ?? []) {
    run.above.clear();
    run.refused.clear();
  }
}

/** Forget every reading (configuration change, tests). */
export function clearSceneMemory() {
  previousReadings.clear();
  followedRuns.clear();
}

const isCount = (value) => Number.isFinite(value);

/**
 * The followed run a departure is, when it comes under an id not seen yet: a
 * day of service the feed left out, or the trip_ids of another version of the
 * timetable (same route, planned at the same minute). Never a run that is on the
 * board under its own id.
 * @param {Map<string, FollowedRun>} runs
 * @param {object} departure
 * @param {Set<FollowedRun>} listed the runs the board shows
 */
function renamedRun(runs, departure, listed) {
  const apart = (run) => Math.abs(run.scheduled - departure.scheduled);
  return [...runs.values()]
    .filter(
      (run) =>
        !listed.has(run) &&
        ((run.tripId === departure.tripId && sameDay(run.date, departure.date)) ||
          (run.route !== '' && run.route === departure.route && apart(run) < SAME_MINUTE_SECONDS)),
    )
    .sort((a, b) => apart(a) - apart(b))[0];
}

/**
 * The marks the departures of a stop just crossed.
 *
 * A bus is followed by its run (trip_id and day of service), so the next bus of
 * the same route taking the place of the one that just left is never mistaken
 * for a crossing. Every mark crossed fires, not only the closest one: a stop
 * read every five minutes can go from 11 to 4 in one step, and a scene waiting
 * for "10" is as entitled to run as one waiting for "5". A run never seen above
 * a mark does not fire it — it appeared, it did not approach.
 *
 * A mark fires once per run: an estimate that goes 6, 4, 6, 4 is one bus, and so
 * is a scheduled one that comes back tracked, later. Once a run was tracked, its
 * scheduled time says nothing any more.
 *
 * An event Gladys did not take is tried once more, by the next read, when it is
 * still the lowest mark of a vehicle that has not left.
 *
 * @param {Map<string, FollowedRun>} runs what is known of the runs, updated
 * @param {{ tripId?: string, date?: string, route: string, scheduled: number,
 *   minutes: number, realtime: boolean, gone?: boolean }[]} departures
 * @param {number} now monotonic clock
 * @returns {{ departure: object, threshold: number, tracking: string, refused?: () => void }[]}
 *   `refused`: to call when Gladys did not take the event (no second time)
 */
function departureCrossings(runs, departures, now) {
  // What Gladys refused after the previous read is tried again by this one only.
  const refused = new Map();
  for (const [id, run] of runs) {
    // A run known under two ids comes twice.
    if (!refused.has(run)) {
      refused.set(run, run.refused);
      run.refused = new Set();
    }
    if (now - run.seenAt > FORGET_RUN_MS) runs.delete(id);
  }
  const followed = departures.filter(({ tripId }) => tripId);
  const idOf = ({ tripId, date }) => `${tripId}|${date ?? ''}`;
  const listed = new Set(followed.map((departure) => runs.get(idOf(departure))));
  const crossings = [];
  for (const departure of followed) {
    const { tripId, date, route, scheduled } = departure;
    const run = runs.get(idOf(departure)) ??
      renamedRun(runs, departure, listed) ?? {
        tripId,
        date,
        route,
        scheduled,
        above: new Set(),
        tracked: false,
        fired: new Set(),
        refused: new Set(),
      };
    runs.set(idOf(departure), run);
    listed.add(run);
    run.seenAt = now;
    run.tracked ||= departure.realtime;
    if (run.tracked && !departure.realtime) continue;
    // Its time is past: nothing to announce any more, however far it was before.
    if (departure.gone) continue;
    const answersTo = departure.realtime ? [TRACKING.LIVE, TRACKING.ALL] : [TRACKING.ALL];
    for (const threshold of DEPARTURE_THRESHOLDS) {
      if (departure.minutes > threshold) {
        run.above.add(threshold);
        continue;
      }
      if (!run.above.has(threshold)) continue;
      for (const tracking of answersTo) {
        const mark = `${tracking}:${threshold}`;
        if (run.fired.has(mark)) continue;
        run.fired.add(mark);
        crossings.push({ departure, threshold, tracking, refused: () => run.refused.add(mark) });
      }
    }
    // "10 minutes" is not worth saying any more once "3 minutes" is true.
    const lowest = DEPARTURE_THRESHOLDS.find((threshold) => departure.minutes <= threshold);
    for (const tracking of answersTo) {
      if (refused.get(run)?.delete(`${tracking}:${lowest}`)) {
        crossings.push({ departure, threshold: lowest, tracking });
      }
    }
  }
  return crossings;
}

/**
 * The events of a stop out of its fresh board, as `{ key, data, refused }`.
 * @param {object} blueprint
 * @param {string} deviceExternalId
 * @param {string} name
 * @param {{ departures: object[] }} board
 * @param {string} language
 */
function stopEvents(blueprint, deviceExternalId, name, board, language) {
  if (!followedRuns.has(blueprint.key)) followedRuns.set(blueprint.key, new Map());
  return departureCrossings(
    followedRuns.get(blueprint.key),
    board.departures,
    performance.now(),
  ).map(({ departure, threshold, tracking, refused }) => ({
    key: SCENE_TRIGGERS.DEPARTURE_APPROACHING,
    data: {
      stop: deviceExternalId,
      stop_name: name,
      route: shownRoute(departure),
      threshold: String(threshold),
      tracking,
      minutes: departure.minutes,
      ...timingOf(departure, language),
    },
    refused,
  }));
}

/** The connection was never made: the event did not leave. */
const NOT_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Whether Gladys certainly did not take an event: it answered with a refusal
 * (`GladysApiError`, any answer that is no success), or was never reached (the
 * SDK lets the "fetch failed" of Node through, its cause tells). An answer that
 * does not come (the `TimeoutError` of the SDK after 15 s, a connection cut)
 * says nothing: the scene may have run, and must not run twice.
 * @param {Error & { cause?: Error & { code?: string, syscall?: string, errors?: Error[] } }} err
 */
function wasNotTaken(err) {
  if (err instanceof GladysApiError) return true;
  // One error per address tried, when the name of Gladys has several.
  return [err?.cause, ...(err?.cause?.errors ?? [])].some(
    (cause) => NOT_CONNECTED.has(cause?.code) || cause?.syscall === 'connect',
  );
}

/**
 * The line events between two reads: one per line whose status changed.
 *
 * "Unknown" is a hole in the feed, not a status: a line going from disrupted
 * to unknown has not been restored, and one never known before is not news. Across
 * the hole, a line is compared with its last known status (`lastKnownLines`).
 *
 * @param {{ lines: { id: string, status: string }[] }} previous
 * @param {{ lines: { id: string, status: string, message: string }[] }} current
 * @returns {{ line: object, event: string }[]}
 */
export function lineEvents(previous, current) {
  const before = new Map((previous?.lines ?? []).map((line) => [line.id, line.status]));
  const events = [];
  for (const line of current?.lines ?? []) {
    const was = before.get(line.id);
    if (!was || was === LINE_STATUS.UNKNOWN || line.status === LINE_STATUS.UNKNOWN) continue;
    if (was === line.status) continue;
    if (line.status === LINE_STATUS.DISRUPTED) {
      events.push({ line, event: LINE_EVENTS.DISRUPTED });
    } else if (line.status === LINE_STATUS.NORMAL) {
      events.push({ line, event: LINE_EVENTS.RESTORED });
    } else if (line.status === LINE_STATUS.NOTICE && was === LINE_STATUS.NORMAL) {
      // A notice after a disruption is the service resuming: the RESTORED
      // event follows once the line is back to normal.
      events.push({ line, event: LINE_EVENTS.NOTICE });
    }
  }
  return events;
}

/**
 * The bike station events between two reads of one station.
 *
 * @param {{ bikes?: number, docks?: number, installed?: boolean }} previous
 * @param {{ bikes?: number, docks?: number, installed?: boolean }} current
 * @returns {string[]} values of BIKE_EVENTS
 */
export function bikeStationEvents(previous, current) {
  // A station leaving the feed (removed for the winter) is one event, not
  // three: it reads as 0 bikes and 0 docks too, and "no bike left" plus "no
  // free dock" on top of "out of service" would run three scenes for one
  // fact. Its return is likewise one "back in service".
  if (current.absent && !previous.absent) {
    return previous.installed === false ? [] : [BIKE_EVENTS.OUT_OF_SERVICE];
  }
  if (previous.absent && !current.absent) {
    return current.installed === false ? [] : [BIKE_EVENTS.BACK_IN_SERVICE];
  }
  if (current.absent) {
    return [];
  }
  const events = [];
  if (isCount(previous.bikes) && isCount(current.bikes)) {
    if (previous.bikes > 0 && current.bikes === 0) events.push(BIKE_EVENTS.NO_BIKE);
    if (previous.bikes === 0 && current.bikes > 0) events.push(BIKE_EVENTS.BIKES_BACK);
  }
  if (isCount(previous.docks) && isCount(current.docks)) {
    if (previous.docks > 0 && current.docks === 0) events.push(BIKE_EVENTS.NO_DOCK);
    if (previous.docks === 0 && current.docks > 0) events.push(BIKE_EVENTS.DOCKS_BACK);
  }
  if (previous.installed === true && current.installed === false) {
    events.push(BIKE_EVENTS.OUT_OF_SERVICE);
  }
  if (previous.installed === false && current.installed === true) {
    events.push(BIKE_EVENTS.BACK_IN_SERVICE);
  }
  return events;
}

/**
 * The scene events between two reads of the lines or of a bike station, as
 * `{ key, data }` ready for `publishSceneEvent`.
 *
 * The device fields (`stop`, `station`) are `source: "devices"` selects: the
 * core compares the external_id sent here with the device the author picked.
 * The line trigger has no device field — there is one line status device —
 * but a `line` select instead.
 *
 * @param {object} blueprint the blueprint that was read
 * @param {string} deviceExternalId
 * @param {string} name the name of the device, for the scene variables
 * @param {unknown} previous the reading before this one
 * @param {unknown} current the reading that was just made
 * @param {string} language
 * @returns {{ key: string, data: Record<string, string | number | boolean | null> }[]}
 */
function sceneEventsBetween(blueprint, deviceExternalId, name, previous, current, language = 'fr') {
  switch (blueprint.type) {
    case LINES_TYPE:
      return lineEvents(previous, current).map(({ line, event }) => ({
        key: SCENE_TRIGGERS.LINE_STATUS_CHANGED,
        data: {
          line: line.id,
          line_name: line.name[language],
          event,
          message: line.message,
        },
      }));
    case BIKE_TYPE:
      return bikeStationEvents(previous, current).map((event) => ({
        key: SCENE_TRIGGERS.BIKE_STATION_CHANGED,
        data: {
          station: deviceExternalId,
          station_name: name,
          event,
          bikes: current.bikes ?? null,
          electric_bikes: current.electricBikes ?? null,
          docks: current.docks ?? null,
        },
      }));
    default:
      return [];
  }
}

/**
 * The line status to compare the next one with: a line now unknown (the alerts are
 * too old) keeps the status it had, which it may have left meanwhile.
 * @param {{ lines: { id: string, status: string }[] } | undefined} previous
 * @param {{ lines: { id: string, status: string }[] }} current
 */
function lastKnownLines(previous, current) {
  const before = new Map((previous?.lines ?? []).map((line) => [line.id, line]));
  return {
    lines: current.lines.map((line) =>
      line.status === LINE_STATUS.UNKNOWN ? (before.get(line.id) ?? line) : line,
    ),
  };
}

/**
 * Remember a fresh reading of a device and fire the scene events it produced.
 *
 * @param {object} gladys
 * @param {object} blueprint
 * @param {string} name the name of the device, for the scene variables
 * @param {unknown} reading what `blueprint.onPoll` returned
 * @param {string} [language]
 */
export async function publishSceneEvents(gladys, blueprint, name, reading, language) {
  if (reading === undefined || reading === null) {
    return;
  }
  const deviceExternalId = blueprint.deviceExternalId(gladys);
  let events = [];
  if (blueprint.type === STOP_TYPE) {
    events = stopEvents(blueprint, deviceExternalId, name, reading, language);
  } else {
    const previous = previousReadings.get(blueprint.key);
    previousReadings.set(
      blueprint.key,
      blueprint.type === LINES_TYPE ? lastKnownLines(previous, reading) : reading,
    );
    if (previous !== undefined) {
      events = sceneEventsBetween(blueprint, deviceExternalId, name, previous, reading, language);
    }
  }
  for (const { key, data, refused } of events) {
    try {
      await gladys.publishSceneEvent(key, data);
      logger.info(`Scene event ${key} fired for ${name}`);
    } catch (err) {
      if (wasNotTaken(err)) refused?.();
      logger.warn(`Scene event ${key} for ${name} could not be published: ${err.message}`);
    }
  }
}
