// -----------------------------------------------------------------------------
// The operator's real-time client: departures, the shared feed cache, the
// stop table mapping, the refusals.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config.js';
import {
  UNKNOWN_ROUTES_MESSAGE,
  clearRealtimeCache,
  departuresFromFeed,
  getTripUpdates,
  realtimeErrorFor,
  RealtimeApiError,
  redact,
  setPolledStops,
  STALE_FEED_MAX_MS,
  FEED_REBUILD_MS,
  FEED_GONE_MESSAGE,
  FEED_REFUSED_MESSAGE,
  DEAD_FEED_SECONDS,
  feedMaxAgeMs,
  looksLikeDocument,
} from '../src/api/realtime.js';
import { fetchBoard } from '../src/api/board.js';
import { clearTransitousCache } from '../src/api/transitous.js';
import { clearPollSchedule, dueForRead, readFloorMs } from '../src/devices/pollSchedule.js';
import { GtfsRealtimeDecodeError } from '../src/api/gtfsRealtime.js';
import { routeLabel } from '../src/api/stops.js';
import { NETWORK } from '../src/network.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';

const NOW_MS = 1_760_100_000_000;
const NOW = NOW_MS / 1000;
const FEED = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;

// 4088 is Grand at Magnolia SB, served by the 70 and the 10; 14496 is a bay
// of Civic Center Transit Center, served by the 94. No key: the feeds are open.
const config = normalizeConfig({ stops: '4088, 4088@10, 14496' });

function feed() {
  return encodeFeed({
    timestamp: NOW,
    entities: [
      {
        tripUpdate: {
          trip: { tripId: 'late', routeId: '70' },
          stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 600, delay: 400 } }],
        },
      },
      {
        tripUpdate: {
          trip: { tripId: 'soon', routeId: '10' },
          stopTimeUpdates: [
            { stopId: '4088', arrival: { time: NOW + 125 } },
            { stopId: '99999', arrival: { time: NOW + 300 } },
          ],
        },
      },
      {
        tripUpdate: {
          trip: { tripId: 'nine', routeId: '94' },
          stopTimeUpdates: [{ stopId: '14496', arrival: { time: NOW + 60 } }],
        },
      },
      {
        tripUpdate: {
          trip: { tripId: 'cancelled', routeId: '70', scheduleRelationship: 3 },
          stopTimeUpdates: [{ stopId: '4088', arrival: { time: NOW + 200 } }],
        },
      },
      {
        tripUpdate: {
          trip: { tripId: 'skips', routeId: '70' },
          stopTimeUpdates: [
            { stopId: '4088', scheduleRelationship: 1, arrival: { time: NOW + 90 } },
          ],
        },
      },
      {
        tripUpdate: {
          trip: { tripId: 'gone', routeId: '70' },
          stopTimeUpdates: [{ stopId: '4088', arrival: { time: NOW - 120 } }],
        },
      },
    ],
  });
}

/** The departures of a board. */
const fetchDepartures = async (...args) => (await fetchBoard(...args)).departures;

beforeEach(() => {
  clearRealtimeCache();
  clearTransitousCache();
});
afterEach(() => restoreFetch());

test('departures are mapped from stop codes, named, sorted and filtered', async () => {
  stubFetch({ [FEED]: feed() });
  const [stop, stopRoute10, other] = config.watched.stops;

  const board = await fetchDepartures(config, stop, { now: NOW_MS, mono: NOW_MS });
  assert.deepEqual(
    board.map((departure) => [departure.tripId, departure.route, departure.minutes]),
    [
      ['soon', '10', 2],
      ['late', '70', 10],
    ],
  );
  assert.equal(board[1].delaySeconds, 400);
  assert.equal(board[0].realtime, true);

  // The route filter keeps the 10 and drops the 70 calling at the same stop.
  const filtered = await fetchDepartures(config, stopRoute10, { now: NOW_MS, mono: NOW_MS });
  assert.deepEqual(
    filtered.map((departure) => departure.tripId),
    ['soon'],
  );

  // Another stop, another route.
  const nine = await fetchDepartures(config, other, { now: NOW_MS, mono: NOW_MS });
  assert.deepEqual(
    nine.map((departure) => [departure.route, departure.minutes]),
    [['94', 1]],
  );
});

test('one read of the open feed serves every stop', async () => {
  const calls = stubFetch({ [FEED]: feed() });
  for (const stop of config.watched.stops) {
    await fetchDepartures(config, stop, { now: NOW_MS, mono: NOW_MS });
  }
  await fetchDepartures(config, config.watched.stops[0], {
    now: NOW_MS + 30_000,
    mono: NOW_MS + 30_000,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, NETWORK.realtime.tripUpdatesUrl);
  assert.match(calls[0].headers['User-Agent'], /^gladys-st-louis-transit\//);

  // A new interval reads again; so does a forced fresh read.
  await fetchDepartures(config, config.watched.stops[0], {
    now: NOW_MS + 60_000,
    mono: NOW_MS + 60_000,
  });
  await getTripUpdates(config, { now: NOW_MS + 61_000, mono: NOW_MS + 61_000, fresh: true });
  assert.equal(calls.length, 3);
});

test('a stop the configuration does not list (a suggestion) is decoded too', async () => {
  stubFetch({ [FEED]: feed() });
  const typedNothing = normalizeConfig();
  const suggested = { id: '4088', routes: [], name: null };
  setPolledStops([suggested]);
  const board = await fetchDepartures(typedNothing, suggested, { now: NOW_MS, mono: NOW_MS });
  assert.equal(board.length, 2);
});

test('a departure just past its time stays on the board for a few seconds', () => {
  const board = departuresFromFeed(
    {
      stopTimes: [
        {
          stopId: '4088',
          routeId: '70',
          tripScheduleRelationship: 0,
          scheduleRelationship: 0,
          arrival: { time: NOW - 20 },
        },
      ],
    },
    { id: '4088', routes: [] },
    NOW,
  );
  assert.equal(board[0].minutes, 0);
});

test('a feed served cut short or empty: the last good read stands in a while', async () => {
  const whole = feed();
  let served = whole;
  stubFetch({ [FEED]: () => served });
  const [stop] = config.watched.stops;
  assert.equal((await fetchDepartures(config, stop, { now: NOW_MS, mono: NOW_MS })).length, 2);

  // The portal serves the file cut short, then empty, while rewriting it.
  served = { status: 200, body: whole.subarray(0, 40) };
  assert.equal(
    (await fetchDepartures(config, stop, { now: NOW_MS + 60_000, mono: NOW_MS + 60_000 })).length,
    2,
  );
  served = new Uint8Array(0);
  assert.equal(
    (await fetchDepartures(config, stop, { now: NOW_MS + 120_000, mono: NOW_MS + 120_000 })).length,
    2,
  );

  // Too old to stand in: the failure shows.
  await assert.rejects(
    fetchDepartures(config, stop, {
      now: NOW_MS + STALE_FEED_MAX_MS + 1000,
      mono: NOW_MS + STALE_FEED_MAX_MS + 1000,
    }),
    GtfsRealtimeDecodeError,
  );
  // Without a good read before, it shows at once.
  clearRealtimeCache();
  await assert.rejects(
    fetchDepartures(config, stop, { now: NOW_MS, mono: NOW_MS }),
    GtfsRealtimeDecodeError,
  );
});

test('a trip Transitous has not listed gets the only direction of its route', () => {
  const board = departuresFromFeed(
    {
      stopTimes: [
        {
          stopId: '14496',
          routeId: '001',
          tripId: 'unlisted',
          tripScheduleRelationship: 0,
          scheduleRelationship: 0,
          arrival: { time: NOW + 120 },
        },
      ],
    },
    { id: '14496', routes: [] },
    NOW,
  );
  // Nothing described yet: no direction rather than a wrong one.
  assert.equal(board[0].headsign, '');
});

test('an open feed refused is not about a key: access restricted, said as such', async () => {
  stubFetch({ [FEED]: { status: 403, body: 'Forbidden: key' } });
  await assert.rejects(
    fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
    (err) => {
      assert.equal(err.status, 403);
      assert.deepEqual(err.userMessage, FEED_REFUSED_MESSAGE);
      assert.doesNotMatch(err.userMessage.en, /key/i);
      assert.doesNotMatch(err.userMessage.fr, /clé/i);
      return true;
    },
  );
  assert.deepEqual(realtimeErrorFor(401, '', 'x').userMessage, FEED_REFUSED_MESSAGE);
  assert.equal(realtimeErrorFor(400, 'bad key', 'x').userMessage, undefined);
  assert.equal(realtimeErrorFor(503, 'Service Unavailable', 'x').userMessage, undefined);
});

test('a network error is reported, and a key would be redacted', async () => {
  globalThis.fetch = async (url, options) => {
    throw new Error(`connect ECONNREFUSED ${url} ${JSON.stringify(options.headers)}`);
  };
  await assert.rejects(
    fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
    (err) => err instanceof RealtimeApiError && /unreachable/.test(err.message),
  );
  assert.equal(redact('a k3y b k3y', 'k3y'), 'a *** b ***');
  assert.equal(redact('text', ''), 'text');
});

test('a trip on a detour, listed twice, is one departure with its route', async () => {
  stubFetch({
    [FEED]: encodeFeed({
      timestamp: NOW,
      entities: [
        {
          // The detour first: named by the trip it modifies, without a route.
          tripUpdate: {
            trip: { affectedTripId: 'T9' },
            stopTimeUpdates: [{ stopId: '4088', arrival: { time: NOW + 300 } }],
          },
        },
        {
          tripUpdate: {
            trip: { tripId: 'T9', routeId: '70' },
            stopTimeUpdates: [{ stopId: '4088', arrival: { time: NOW + 300 } }],
          },
        },
      ],
    }),
  });
  const board = await fetchDepartures(config, config.watched.stops[0], {
    now: NOW_MS,
    mono: NOW_MS,
  });
  assert.deepEqual(
    board.map((departure) => [departure.tripId, departure.route]),
    [['T9', '70']],
  );
});

test('a wall clock set back 4 min neither keeps the feed fresh nor reads it early', async () => {
  const calls = stubFetch({ [FEED]: feed() });
  const stop = config.watched.stops[0];
  await fetchDepartures(config, stop, { now: NOW_MS, mono: 1_000 });
  // 4 min back on the wall clock (more would date the feed in the future), a
  // minute later on the monotonic one: read.
  await fetchDepartures(config, stop, { now: NOW_MS - 240_000, mono: 61_000 });
  assert.equal(calls.length, 2);
  // 9 min forward on the wall clock (an hour would make the feed look dead),
  // 10 s later: not read again.
  await fetchDepartures(config, stop, { now: NOW_MS + 540_000, mono: 71_000 });
  assert.equal(calls.length, 2);
});

test('the feed is never read again under 54 s, the minimum interval included', async () => {
  // The agency rebuilds the feed every 60 s: that is the shortest interval.
  const fast = normalizeConfig({ stops: '4088', departures_poll_frequency: 30 });
  assert.equal(fast.departures_poll_frequency, 60);
  const calls = stubFetch({ [FEED]: feed() });
  await getTripUpdates(fast, { now: NOW_MS, mono: 0 });
  await getTripUpdates(fast, { now: NOW_MS + 53_900, mono: 53_900 });
  assert.equal(calls.length, 1);
  assert.equal(FEED_REBUILD_MS, 60_000);
  assert.equal(feedMaxAgeMs(config), 54_000);
  assert.equal(feedMaxAgeMs({ ...config, departures_poll_frequency: 120 }), 114_000);
  // Under the 55 s the poll schedule lets a 60 s device through again.
  await getTripUpdates(fast, { now: NOW_MS + 54_000, mono: 54_000 });
  assert.equal(calls.length, 2);
  // An interval asked under the floor is raised to it.
  assert.equal(feedMaxAgeMs({ ...fast, departures_poll_frequency: 10 }), 54_000);
});

// --- Cadence (review r1, I1) ------------------------------------------------------

/**
 * Ticks of a device on a controlled monotonic clock, as pollDevice runs them:
 * the schedule decides, and a due stop reads the departures (a few ms later).
 * Returns the instants of the network reads.
 */
async function readsOnTicks(ticks, intervalMs, read) {
  clearPollSchedule();
  const reads = [];
  for (const at of ticks) {
    if (!dueForRead('transit-stop:4088', intervalMs, at)) continue;
    const before = reads.length;
    if (await read(at + 5)) reads.push(at);
    assert.ok(reads.length - before <= 1);
  }
  clearPollSchedule();
  return reads;
}

for (const seconds of [60, 66, 90, 120]) {
  test(`a ${seconds} s refresh reads the feed every ${seconds} s, never twice that (jitter, second trigger)`, async () => {
    const interval = seconds * 1000;
    const cfg = normalizeConfig({ stops: '4088', departures_poll_frequency: seconds });
    const calls = stubFetch({ [FEED]: feed() });
    const stop = cfg.watched.stops[0];
    const read = async (mono) => {
      const before = calls.length;
      await fetchDepartures(cfg, stop, { now: NOW_MS, mono });
      return calls.length > before;
    };
    const gaps = (reads) => reads.slice(1).map((at, i) => at - reads[i]);
    // The internal loop alone, ticks drifting a few ms under the interval.
    const loop = Array.from({ length: 12 }, (_, k) => k * (interval - 30));
    const alone = await readsOnTicks(loop, interval, read);
    assert.equal(alone.length, 12, `reads at ${alone}`);
    assert.ok(
      gaps(alone).every((gap) => gap < interval + 1_000),
      `gaps ${gaps(alone)}`,
    );
    // With the core ticking too, at several offsets of the loop.
    for (const shift of [1_000, interval / 2, interval - 3_000, interval - 10]) {
      clearRealtimeCache();
      const both = [...loop, ...loop.map((at) => at + shift)].sort((a, b) => a - b);
      const reads = await readsOnTicks(both, interval, read);
      assert.ok(
        gaps(reads).every((gap) => gap >= readFloorMs(interval) && gap < interval + 1_000),
        `${shift}: ${gaps(reads)}`,
      );
      assert.ok(reads.length >= 11, `${shift}: ${reads.length} reads`);
    }
  });
}

test('at 60 s, a tick 59.9 s after the last read reads the network, never the cache', async () => {
  const fast = normalizeConfig({ stops: '4088', departures_poll_frequency: 60 });
  const calls = stubFetch({ [FEED]: feed() });
  const stop = fast.watched.stops[0];
  clearPollSchedule();
  assert.equal(dueForRead('transit-stop:4088', 60_000, 0), true);
  await fetchDepartures(fast, stop, { now: NOW_MS, mono: 2 });
  assert.equal(dueForRead('transit-stop:4088', 60_000, 59_900), true);
  await fetchDepartures(fast, stop, { now: NOW_MS + 59_900, mono: 59_902 });
  assert.equal(calls.length, 2);
  clearPollSchedule();
});

test('a 5-minute source ticked twice a minute is read every 300 s, not 270 s', async () => {
  assert.equal(readFloorMs(30_000), 27_000);
  assert.equal(readFloorMs(60_000), 55_000);
  assert.equal(readFloorMs(300_000), 295_000);
  assert.equal(readFloorMs(200), 180);
  const loop = Array.from({ length: 11 }, (_, k) => k * 60_000);
  const both = [...loop, ...loop.map((at) => at + 30_000)].sort((a, b) => a - b);
  const reads = await readsOnTicks(both, 300_000, async () => true);
  assert.deepEqual(reads, [0, 300_000, 600_000]);
});

// --- One read for devices created together (review r1, M5) --------------------

test('three stops created within a second read the feed once, each decoded', async () => {
  const calls = stubFetch({ [FEED]: feed() });
  const first = normalizeConfig({ stops: '4088' });
  const a = await getTripUpdates(first, { now: NOW_MS, mono: 0, stops: [{ id: '4088' }] });
  const b = await getTripUpdates(first, {
    now: NOW_MS,
    mono: 300,
    stops: [{ id: '4088' }, { id: '14496' }],
  });
  const c = await getTripUpdates(first, {
    now: NOW_MS,
    mono: 600,
    stops: [{ id: '4088' }, { id: '14496' }, { id: '16089' }],
  });
  assert.equal(calls.length, 1);
  assert.ok(a.stopTimes.every((stopTime) => stopTime.stopId === '4088'));
  assert.ok(b.stopTimes.some((stopTime) => stopTime.stopId === '14496'));
  assert.ok(c.stopTimes.some((stopTime) => stopTime.stopId === '14496'));
  // Concurrent askers of different stops share one read too.
  clearRealtimeCache();
  await Promise.all([
    getTripUpdates(first, { now: NOW_MS, mono: 0, stops: [{ id: '4088' }] }),
    getTripUpdates(first, { now: NOW_MS, mono: 0, stops: [{ id: '14496' }] }),
  ]);
  assert.equal(calls.length, 2);
});

// --- A stopped feed (review r1, M4) -------------------------------------------

test('a TripUpdates feed stopped for over 10 min fails with a message, never a stale board', async () => {
  const stop = config.watched.stops[0];
  const at = (timestamp) =>
    encodeFeed({
      timestamp,
      entities: [
        {
          tripUpdate: {
            trip: { tripId: 'late', routeId: '70' },
            stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 300 } }],
          },
        },
      ],
    });
  assert.equal(DEAD_FEED_SECONDS, 10 * 60);
  stubFetch({ [FEED]: at(NOW - 11 * 60) });
  await assert.rejects(fetchDepartures(config, stop, { now: NOW_MS, mono: 0 }), (err) => {
    assert.ok(err instanceof RealtimeApiError);
    assert.match(err.userMessage.en, /not been updated for 11 min/);
    assert.match(err.userMessage.fr, /depuis 11 min/);
    return true;
  });
  // 9 min old: still shown (logged as late).
  clearRealtimeCache();
  stubFetch({ [FEED]: at(NOW - 9 * 60) });
  const board = await fetchDepartures(config, stop, { now: NOW_MS, mono: 0 });
  assert.equal(board.length, 1);
  // Undated, or dated in the future: not believed either, and said as such.
  for (const timestamp of [undefined, 0, NOW + 6 * 60, NOW * 1000]) {
    clearRealtimeCache();
    stubFetch({ [FEED]: at(timestamp) });
    await assert.rejects(
      fetchDepartures(config, stop, { now: NOW_MS, mono: 0 }),
      (err) => err instanceof RealtimeApiError && /is not dated/.test(err.userMessage.en),
      String(timestamp),
    );
  }
  // A clock a little off is not a feed from the future.
  clearRealtimeCache();
  stubFetch({ [FEED]: at(NOW + 4 * 60) });
  assert.equal((await fetchDepartures(config, stop, { now: NOW_MS, mono: 0 })).length, 1);
});

test('a filtered stop whose departures name unknown routes fails, never "no departure"', async () => {
  // The day of a service change: the feed carries route_ids no table knows.
  const stop = normalizeConfig({ stops: '4088@70' }).watched.stops[0];
  const of = (tripId, routeId) => ({
    tripUpdate: {
      trip: { tripId, routeId },
      stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 300 } }],
    },
  });
  const serve = (...entities) => {
    clearRealtimeCache();
    stubFetch({ [FEED]: encodeFeed({ timestamp: NOW, entities }) });
  };
  serve(of('U1', '29972'));
  await assert.rejects(fetchDepartures(config, stop, { now: NOW_MS, mono: 0 }), (err) => {
    assert.deepEqual(err.userMessage, UNKNOWN_ROUTES_MESSAGE);
    return true;
  });
  // A departure of the wanted route is enough to answer.
  serve(of('U1', '29972'), of('K1', '19972'));
  const board = await fetchDepartures(config, stop, { now: NOW_MS, mono: 0 });
  assert.deepEqual(
    board.map((departure) => [departure.tripId, departure.route]),
    [['K1', '70']],
  );
  // Another route, known: the stop has no departure of the 70, really.
  serve(of('K2', '19948'));
  assert.deepEqual(await fetchDepartures(config, stop, { now: NOW_MS, mono: 0 }), []);
  // Without a filter the departure shows, without its route.
  serve(of('U1', '29972'));
  const all = await fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: 0 });
  assert.deepEqual(
    all.map((departure) => [departure.tripId, departure.route]),
    [['U1', '']],
  );
});

test('a night without any trip is "no departure", never an error', async () => {
  // The real feed at 02:00: its header, no entity (or trips elsewhere).
  stubFetch({ [FEED]: encodeFeed({ timestamp: NOW - 20, entities: [] }) });
  const board = await fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: 0 });
  assert.deepEqual(board, []);
});

// --- A cancelled trip and its twin (review r1, M3) ----------------------------

test('a trip cancelled in one of its twin updates is not shown, whichever comes first', async () => {
  const cancelled = {
    tripUpdate: {
      trip: { tripId: 'C1', routeId: '8', scheduleRelationship: 3 },
      stopTimeUpdates: [],
    },
  };
  const twin = {
    tripUpdate: {
      // The twin: modified_trip only, no relationship, the same stop times.
      trip: { affectedTripId: 'C1' },
      tripProperties: { tripId: 'C1', tripHeadsign: '8 SHAW TO CIVIC CENTER' },
      stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 300 } }],
    },
  };
  const kept = {
    tripUpdate: {
      trip: { tripId: 'K1', routeId: '70' },
      stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 400 } }],
    },
  };
  for (const entities of [
    [cancelled, twin, kept],
    [twin, kept, cancelled],
  ]) {
    clearRealtimeCache();
    stubFetch({ [FEED]: encodeFeed({ timestamp: NOW, entities }) });
    const board = await fetchDepartures(config, config.watched.stops[0], {
      now: NOW_MS,
      mono: 0,
    });
    assert.deepEqual(
      board.map((departure) => departure.tripId),
      ['K1'],
    );
  }
  // DELETED (7) is a trip that does not run either.
  clearRealtimeCache();
  const deleted = {
    tripUpdate: {
      trip: { tripId: 'D1', routeId: '70', scheduleRelationship: 7 },
      stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 200 } }],
    },
  };
  stubFetch({ [FEED]: encodeFeed({ timestamp: NOW, entities: [deleted, kept] }) });
  const board = await fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: 0 });
  assert.deepEqual(
    board.map((departure) => departure.tripId),
    ['K1'],
  );
  // Read on the stop time itself too (a feed translated without the list of
  // cancelled trips, like the NextBus one).
  const stopTime = (tripId, relationship) => ({
    stopId: '4088',
    routeId: '70',
    tripId,
    tripScheduleRelationship: relationship,
    scheduleRelationship: 0,
    departure: { time: NOW + 300 },
  });
  const translated = departuresFromFeed(
    { stopTimes: [stopTime('D2', 7), stopTime('C2', 3), stopTime('K2', 0)] },
    { id: '4088', routes: [] },
    NOW,
  );
  assert.deepEqual(
    translated.map((departure) => departure.tripId),
    ['K2'],
  );
});

// --- Twins named by their affected trip only -----------------------------------

test('a cancellation naming only the trip it affects still removes that trip', async () => {
  const entities = [
    {
      tripUpdate: {
        trip: { affectedTripId: 'C9', scheduleRelationship: 3 },
        stopTimeUpdates: [],
      },
    },
    {
      tripUpdate: {
        trip: { tripId: 'C9', routeId: '70' },
        stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + 300 } }],
      },
    },
  ];
  for (const order of [entities, [...entities].reverse()]) {
    clearRealtimeCache();
    stubFetch({ [FEED]: encodeFeed({ timestamp: NOW, entities: order }) });
    assert.deepEqual(
      await fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: 0 }),
      [],
    );
  }
});

test('the real route_ids of both service periods give the labels riders read', async () => {
  const update = (tripId, routeId, seconds) => ({
    tripUpdate: {
      trip: { tripId, routeId },
      stopTimeUpdates: [{ stopId: '4088', departure: { time: NOW + seconds, delay: 60 } }],
    },
  });
  stubFetch({
    [FEED]: encodeFeed({
      timestamp: NOW - 15,
      entities: [update('A', '19972', 120), update('B', '20006', 240), update('C', '19981', 360)],
    }),
  });
  const board = await fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: 0 });
  assert.deepEqual(
    board.map((departure) => departure.route),
    ['70', '12X', '94'],
  );
});

test('the keys of the prototype are no routes: the input is the feed’s', () => {
  for (const word of ['toString', 'valueOf', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.equal(routeLabel(word), null, word);
    assert.equal(NETWORK.gtfs.routeLabel({ route_short_name: word }) ?? null, null, word);
  }
  assert.equal(NETWORK.gtfs.routeLabel({ route_short_name: 'MLR' }), 'Red Line');
  assert.equal(NETWORK.gtfs.routeLabel({ route_short_name: 'MLB' }), 'Blue Line');
  assert.equal(NETWORK.gtfs.routeLabel({ route_short_name: '70' }), null);
});

test('a withdrawn feed (404, 410, a web page) says so, never an empty board', async () => {
  for (const answer of [
    { status: 404, body: '<html>Not found</html>', headers: { 'Content-Type': 'text/html' } },
    { status: 410, body: '' },
    {
      status: 200,
      body: '<!DOCTYPE html><html><body>Open Data Hub</body></html>',
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    },
  ]) {
    clearRealtimeCache();
    stubFetch({ [FEED]: answer });
    await assert.rejects(
      fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
      (err) => {
        assert.ok(err instanceof RealtimeApiError, String(err));
        assert.deepEqual(err.userMessage, FEED_GONE_MESSAGE);
        return true;
      },
      `HTTP ${answer.status}`,
    );
  }
  // A web page announced as such is not read at all, whatever its body.
  clearRealtimeCache();
  stubFetch({
    [FEED]: { status: 200, body: 'Service unavailable', headers: { 'Content-Type': 'text/html' } },
  });
  await assert.rejects(
    fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
    (err) => err instanceof RealtimeApiError && err.userMessage === FEED_GONE_MESSAGE,
  );
  // A web page or an error document without its Content-Type (or served as
  // octet-stream) is no feed either: the feed gone, not a feed cut short.
  for (const body of [
    '<!DOCTYPE html><html></html>',
    '\n\n  <html><body>Dataset removed</body></html>',
    '<?xml version="1.0"?><Error><Code>NoSuchKey</Code></Error>',
    '<Error><Code>AccessDenied</Code></Error>',
    '{"error":{"code":404,"message":"Item does not exist"}}',
    ' { "status": "error" }',
  ]) {
    for (const headers of [{}, { 'Content-Type': 'application/octet-stream' }]) {
      clearRealtimeCache();
      stubFetch({ [FEED]: { status: 200, body, headers } });
      await assert.rejects(
        fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
        (err) => {
          assert.ok(err instanceof RealtimeApiError, `${body}: ${err}`);
          assert.deepEqual(err.userMessage, FEED_GONE_MESSAGE);
          return true;
        },
      );
    }
  }
  // A real feed is never taken for a document: a header alone, a feed whose
  // header is 60 bytes long ("\n<", the tag then the length), any feed.
  assert.equal(looksLikeDocument(encodeFeed({ timestamp: NOW, entities: [] })), false);
  assert.equal(looksLikeDocument(feed()), false);
  const long = encodeFeed({ timestamp: NOW, version: 'x'.repeat(52), entities: [] });
  assert.deepEqual([...long.subarray(0, 2)], [0x0a, 0x3c]);
  assert.equal(looksLikeDocument(long), false);
  // Other bodies that are not a feed stay decode errors (the last good read
  // may stand in).
  clearRealtimeCache();
  stubFetch({ [FEED]: { status: 200, body: 'Maintenance' } });
  await assert.rejects(
    fetchDepartures(config, config.watched.stops[0], { now: NOW_MS, mono: NOW_MS }),
    GtfsRealtimeDecodeError,
  );
  assert.match(FEED_GONE_MESSAGE.en, /www\.metrostlouis\.org\/developer-resources/);
  assert.match(FEED_GONE_MESSAGE.fr, /retiré ou déplacé/);
});
