// -----------------------------------------------------------------------------
// The board of a stop: the real-time feed completed with the timetable, one
// departure per bus, and what is said when one of the two is missing.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchBoard, ROUTES_MISSING, TIMETABLE_MISSING } from '../src/api/board.js';
import { clearRealtimeCache, UNKNOWN_ROUTES_MESSAGE } from '../src/api/realtime.js';
import { clearTransitousCache, TIMETABLE_REFRESH_MS } from '../src/api/transitous.js';
import { normalizeConfig } from '../src/config.js';
import { NETWORK } from '../src/network.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { stopTimesPayload } from './helpers/fixtures.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';

const NOW_MS = Date.UTC(2026, 9, 11, 16, 0, 0);
const NOW = NOW_MS / 1000;
const TODAY = '20261011';
const YESTERDAY = '20261010';
const FEED = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;
const TIMETABLE = '/v5/stoptimes';
const CANCELED = 3;
const SKIPPED = 1;
const NO_DATA = 2;
const config = normalizeConfig({ stops: '4088' });

/** A stop update of the feed, `minutes` from now, `delay` seconds late. */
const call = (minutes, { stopId = '4088', delay = 0, ...rest } = {}) => ({
  stopId,
  departure: { time: NOW + minutes * 60, delay },
  ...rest,
});
const trip = (tripId, stopTimeUpdates, { endsHere, ...descriptor } = {}) => ({
  tripUpdate: {
    trip: { tripId, routeId: '70', startDate: TODAY, ...descriptor },
    stopTimeUpdates,
    endsHere,
  },
});

/** The board of 4088, from the trips of the feed and the timetable entries. */
async function boardOf(entities, timetable, { routes = [], at = 0, stop = '4088' } = {}) {
  clearRealtimeCache();
  clearTransitousCache();
  restoreFetch();
  stubFetch({
    [FEED]: encodeFeed({ timestamp: NOW + at, entities }),
    [TIMETABLE]: Array.isArray(timetable) ? stopTimesPayload(NOW_MS, timetable) : timetable,
  });
  return fetchBoard(config, { id: stop, routes }, { now: NOW_MS + at * 1000, mono: 1_000_000 });
}
const lines = ({ departures }) =>
  departures.map(({ tripId, minutes, realtime }) => `${tripId} ${realtime ? '' : '~'}${minutes}`);

beforeEach(() => {
  clearRealtimeCache();
  clearTransitousCache();
});
afterEach(() => restoreFetch());

test('I1: a bus not yet departed from its terminus is on the board, as scheduled', async () => {
  const board = await boardOf([], [{ minutes: 10, tripId: 'A' }]);
  assert.deepEqual(lines(board), ['A ~10']);
  assert.equal(board.incomplete, null);
  const [departure] = board.departures;
  assert.deepEqual([departure.route, departure.headsign], ['70', 'Downtown']);
});

test('r3 I1: a bus listed a few seconds after its time is marked as gone', async () => {
  for (const [at, gone] of [
    [0, false],
    [1, true],
  ]) {
    const timetable = [
      { minutes: 0, tripId: 'A' },
      { minutes: 0, tripId: 'B' },
      { minutes: 300, tripId: 'Z' },
    ];
    const board = await boardOf([trip('A', [call(0)])], timetable, { at });
    assert.deepEqual(
      board.departures
        .slice(0, 2)
        .map((departure) => [departure.minutes, departure.realtime, departure.gone]),
      [
        [0, true, gone],
        [0, false, gone],
      ],
    );
  }
});

test('a tracked trip shows once, predicted, the others scheduled, soonest first', async () => {
  const board = await boardOf(
    [trip('A', [call(14, { delay: 240 })])],
    [
      { minutes: 10, tripId: 'A' },
      { minutes: 12, tripId: 'B' },
      { minutes: 30, tripId: 'C' },
      // Already gone in the timetable, not followed.
      { minutes: -1, tripId: 'D' },
    ],
  );
  assert.deepEqual(lines(board), ['B ~12', 'A 14', 'C ~30']);
});

test('a cancelled trip does not come back as scheduled, from either source', async () => {
  const board = await boardOf(
    [trip('A', [], { scheduleRelationship: CANCELED })],
    [
      { minutes: 10, tripId: 'A' },
      { minutes: 12, tripId: 'B', cancelled: true },
      { minutes: 20, tripId: 'C' },
    ],
  );
  assert.deepEqual(lines(board), ['C ~20']);
});

test('the day of service counts: yesterday’s cancellation leaves today’s trip', async () => {
  const cancelled = (startDate) => [trip('A', [], { scheduleRelationship: CANCELED, startDate })];
  const timetable = [{ minutes: 10, tripId: 'A', date: TODAY }];
  assert.deepEqual(lines(await boardOf(cancelled(YESTERDAY), timetable)), ['A ~10']);
  assert.deepEqual(lines(await boardOf(cancelled(TODAY), timetable)), []);
  // Undated: the same day, a cancelled bus is never announced.
  assert.deepEqual(lines(await boardOf(cancelled(undefined), timetable)), []);
  // The predictions too: yesterday's run still going, today's to come.
  const both = await boardOf(
    [
      trip('A', [], { scheduleRelationship: CANCELED, startDate: YESTERDAY }),
      trip('A', [call(5)], { startDate: TODAY }),
    ],
    [],
  );
  assert.deepEqual(lines(both), ['A 5']);
  // Yesterday's late run at the stop does not hide today's.
  const late = await boardOf([trip('A', [call(5)], { startDate: YESTERDAY })], timetable);
  assert.deepEqual(lines(late), ['A 5', 'A ~10']);
});

test('a bus that has gone by early does not come back; one with no data stays', async () => {
  // Followed further down the line, at a stop planned 8 minutes after ours.
  const early = await boardOf(
    [trip('A', [call(5, { stopId: '999', delay: -180 })])],
    [{ minutes: 2, tripId: 'A' }],
  );
  assert.deepEqual(lines(early), []);
  // Its next stop is planned before ours: it is still to come.
  const ahead = await boardOf(
    [trip('A', [call(1, { stopId: '999' })])],
    [{ minutes: 2, tripId: 'A' }],
  );
  assert.deepEqual(lines(ahead), ['A ~2']);
  const skipped = await boardOf(
    [trip('A', [{ stopId: '4088', scheduleRelationship: SKIPPED }])],
    [{ minutes: 2, tripId: 'A' }],
  );
  assert.deepEqual(lines(skipped), []);
  const noData = await boardOf(
    [trip('A', [{ stopId: '4088', scheduleRelationship: NO_DATA }])],
    [{ minutes: 2, tripId: 'A' }],
  );
  assert.deepEqual(lines(noData), ['A ~2']);
});

test('trip ids a version apart: the same route planned the same minute is one bus', async () => {
  const board = (route, delay) =>
    boardOf(
      [trip('new', [call(14, { delay })], { routeId: route })],
      [{ minutes: 10, tripId: 'old' }],
    );
  assert.deepEqual(lines(await board('70', 240)), ['new 14']);
  assert.deepEqual(lines(await board('10', 240)), ['old ~10', 'new 14'], 'another route');
  assert.deepEqual(lines(await board('70', 0)), ['old ~10', 'new 14'], 'another time');
  // Both ids known: two buses planned together are two buses.
  const twins = await boardOf(
    [trip('A', [call(10)])],
    [
      { minutes: 10, tripId: 'A' },
      { minutes: 10, tripId: 'B' },
    ],
  );
  assert.deepEqual(lines(twins), ['A 10', 'B ~10']);
});

test('a trip ending at the stop is no departure; a loop leaving it again is one', async () => {
  const arrival = [call(3, { stopId: '999' }), call(5)];
  assert.deepEqual(lines(await boardOf([trip('A', arrival, { endsHere: true })], [])), []);
  assert.deepEqual(lines(await boardOf([trip('A', arrival)], [])), ['A 5']);
  // It starts and ends here (two updates of the last stop, as the feed doubles
  // them on some trips): the start only.
  const loop = [call(5), call(9, { stopId: '999' }), call(12), call(12)];
  assert.deepEqual(lines(await boardOf([trip('A', loop, { endsHere: true })], [])), ['A 5']);
  const planned = await boardOf(
    [],
    [
      { minutes: 5, tripId: 'A' },
      { minutes: 8, tripId: 'A' },
    ],
  );
  assert.deepEqual(lines(planned), ['A ~5']);
});

test('the board stops short of 999 minutes, which means "no departure"', async () => {
  const board = await boardOf(
    [trip('A', [call(998), call(999)]), trip('B', [call(999)])],
    [
      { minutes: 997, tripId: 'C' },
      { minutes: 999, tripId: 'D' },
    ],
  );
  assert.deepEqual(lines(board), ['C ~997', 'A 998']);
});

test('the timetable down: the tracked buses and a note, never "no departure"', async () => {
  const down = { status: 503, body: 'down' };
  const board = await boardOf([trip('A', [call(5)])], down);
  assert.deepEqual(lines(board), ['A 5']);
  assert.deepEqual(board.incomplete, TIMETABLE_MISSING.partial);
  await assert.rejects(boardOf([], down), (err) => {
    assert.deepEqual(err.userMessage, TIMETABLE_MISSING.nothing);
    return true;
  });
  // Both answered, nothing planned: that is "no departure".
  assert.deepEqual(await boardOf([], []), { departures: [], incomplete: null });
});

test('a timetable no longer renewed is said incomplete when it runs low', async () => {
  const entries = Array.from({ length: 12 }, (_, index) => ({ minutes: 40 + index }));
  const read = async (count) => {
    clearTransitousCache();
    clearRealtimeCache();
    restoreFetch();
    const feed = (now) => encodeFeed({ timestamp: now / 1000 });
    stubFetch({
      [FEED]: feed(NOW_MS),
      [TIMETABLE]: stopTimesPayload(NOW_MS, entries.slice(0, count)),
    });
    const stop = { id: '4088', routes: [] };
    await fetchBoard(config, stop, { now: NOW_MS, mono: 1_000_000 });
    restoreFetch();
    const later = NOW_MS + TIMETABLE_REFRESH_MS;
    stubFetch({ [FEED]: feed(later), [TIMETABLE]: { status: 503, body: '' } });
    const mono = 1_000_000 + TIMETABLE_REFRESH_MS;
    await fetchBoard(config, stop, { now: later, mono });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return fetchBoard(config, stop, { now: later, mono: mono + 1000 });
  };
  assert.equal((await read(12)).incomplete, null);
  assert.deepEqual((await read(9)).incomplete, TIMETABLE_MISSING.partial);
});

test('I4: a filtered stop with unnamed routes is uncertain, never "no departure"', async () => {
  const unnamed = [{ minutes: 10, tripId: 'A', routeId: '99999', shortName: '' }];
  await assert.rejects(boardOf([], unnamed, { routes: ['70'] }), (err) => {
    assert.deepEqual(err.userMessage, UNKNOWN_ROUTES_MESSAGE);
    return true;
  });
  const partial = await boardOf([], [...unnamed, { minutes: 12, tripId: 'B' }], {
    routes: ['70'],
  });
  assert.deepEqual(lines(partial), ['B ~12']);
  assert.deepEqual(partial.incomplete, ROUTES_MISSING.partial);
  // The timetable names the route of a prediction whose route_id is new.
  const named = await boardOf(
    [trip('A', [call(11)], { routeId: '99999' })],
    [{ minutes: 11, tripId: 'A', routeId: '99999', shortName: '70' }],
    { routes: ['70'] },
  );
  assert.deepEqual(lines(named), ['A 11']);
  assert.equal(named.departures[0].route, '70');
  assert.equal(named.incomplete, null);
  // Without a filter nothing is left out: shown, unnamed.
  const all = await boardOf([], unnamed);
  assert.deepEqual([all.departures[0].route, all.incomplete], ['', null]);
});

test('the route filter applies to the timetable', async () => {
  const board = await boardOf(
    [],
    [
      { minutes: 5, tripId: 'A' },
      { minutes: 6, tripId: 'B', routeId: '10', shortName: '10' },
    ],
    { routes: ['10'] },
  );
  assert.deepEqual(lines(board), ['B ~6']);
});

test('a rail station reads its timetable only, and says when it is down', async () => {
  const calls = stubFetch({
    [TIMETABLE]: stopTimesPayload(NOW_MS, [
      { minutes: 5, stopId: '10634', routeId: '20008R', shortName: 'MLR' },
    ]),
  });
  const options = { source: 'schedule', now: NOW_MS, mono: 1_000_000 };
  const board = await fetchBoard(config, { id: '10634', routes: [] }, options);
  assert.deepEqual(lines(board), ['T0 ~5']);
  assert.equal(board.departures[0].route, 'Red Line');
  assert.equal(calls.length, 1);
  clearTransitousCache();
  restoreFetch();
  stubFetch({ [TIMETABLE]: { status: 503, body: '' } });
  await assert.rejects(
    fetchBoard(config, { id: '10634', routes: [] }, options),
    (err) => err.name === 'TransitousError' && /horaires/.test(err.userMessage.fr),
  );
});

test('the feed down stays an error: the timetable is no traffic state', async () => {
  stubFetch({
    [FEED]: { status: 503, body: '' },
    [TIMETABLE]: stopTimesPayload(NOW_MS, [{ minutes: 5 }]),
  });
  await assert.rejects(
    fetchBoard(config, { id: '4088', routes: [] }, { now: NOW_MS, mono: 1_000_000 }),
  );
});
