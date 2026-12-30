// -----------------------------------------------------------------------------
// Payloads shared by the suites. The Transitous ones follow
// api.transitous.org (trimmed to the fields the integration reads); the
// alerts are GTFS-Realtime, encoded by the test encoder (Alert/Alerts.pb).
//
// Stops are network landmarks of the stop table (gtfs/stops.json). The stop
// code on the sign is also the stop_id of the feeds:
//   4088   Grand at Magnolia SB
//   14496  Civic Center Transit Center (one bay among five, one name for all)
//   7852   Civic Center Transit Center (another bay)
//   16089  Central West End Transit Center   (the test house)
//   10634  Lambert Airport Terminal 1 Station (light rail: timetable only)
// The routes the tests make call there (70, 10, 94, 95, 97…) exist in the route
// table; which stop they call at is synthetic. The lines device holds the two
// light rail lines, whose route_ids change at every service change (Red Line:
// 20008R until 2026-12-27, 20010R after).
// -----------------------------------------------------------------------------

import { NETWORK } from '../../src/network.js';
import { encodeFeed } from './gtfsRealtimeEncoder.js';

// --- Service alerts ------------------------------------------------------------

/** A route_id of each line, as the static GTFS of 2026-12 numbers them. */
export const routeOf = (lineId) => ({ red: '20008R', blue: '20008B' })[lineId];

/** An alert about a whole route (no stop named). */
export function lineAlert(lineId, text = 'Red Line service suspended due to weather.', extra = {}) {
  return {
    effect: 1, // NO_SERVICE
    severity: 3,
    informedEntities: [{ routeId: routeOf(lineId) }],
    headerText: [{ text, language: 'en' }],
    ...extra,
  };
}

/**
 * An alerts feed, encoded. Dated now by default: a feed older than 10 minutes
 * makes every line unknown (src/api/lines.js).
 */
export function alertsFeed(alerts = [], timestamp = Math.floor(Date.now() / 1000)) {
  return encodeFeed({
    timestamp,
    entities: alerts.map((alert, index) => ({ id: `alert-${index}`, alert })),
  });
}

// --- Transitous ---------------------------------------------------------------

/**
 * /v5/stoptimes for one stop: departures `minutes` from `now` (ms). The
 * default route is the 70, leaving from Grand at Magnolia SB.
 */
export function stopTimesPayload(now, entries) {
  const iso = (ms) => new Date(ms).toISOString();
  const prefix = NETWORK.transitousPrefix;
  return {
    stopTimes: entries.map(
      (
        {
          minutes,
          routeId = '70',
          shortName = '70',
          headsign = 'Downtown',
          stopId = '4088',
          delayMinutes = 0,
          cancelled = false,
          realTime = false,
          pickupType = 'NORMAL',
          tripId,
          date = '20261011',
        },
        index,
      ) => ({
        place: {
          name: 'Grand at Magnolia SB',
          stopId: `${prefix}${stopId}`,
          departure: iso(now + (minutes + delayMinutes) * 60_000),
          scheduledDeparture: iso(now + minutes * 60_000),
          pickupType,
        },
        realTime,
        headsign,
        tripId: `${date}_04:31_${prefix}${tripId ?? `T${index}`}`,
        routeId: `${prefix}${routeId}`,
        routeShortName: shortName,
        cancelled,
        tripCancelled: false,
      }),
    ),
  };
}
