// -----------------------------------------------------------------------------
// "Departure approaching", from the boards of successive reads: which buses
// start a scene, once per run and mark, and what the scene is told.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { GladysApiError } from '@gladysassistant/integration-sdk';
import { fetchBoard } from '../src/api/board.js';
import { clearRealtimeCache } from '../src/api/realtime.js';
import { clearTransitousCache } from '../src/api/transitous.js';
import { normalizeConfig } from '../src/config.js';
import { NETWORK } from '../src/network.js';
import {
  clearSceneMemory,
  forgetSceneReading,
  publishSceneEvents,
  SCENE_TRIGGERS,
} from '../src/scenes/triggers.js';
import { createFakeGladys } from './helpers/fakeGladys.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { stopTimesPayload } from './helpers/fixtures.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';

const NOW_MS = Date.UTC(2026, 9, 11, 16, 0, 0);
const NOW = NOW_MS / 1000;
const TODAY = '20261011';
const YESTERDAY = '20261010';
const FEED = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;
const RAIL_STATION = '10634';
const config = normalizeConfig({ stops: '4088' });

beforeEach(() => {
  clearRealtimeCache();
  clearTransitousCache();
  clearSceneMemory();
});
afterEach(() => restoreFetch());

/** A tracked bus due at the stop `minutes` after NOW, `delay` minutes late. */
const bus = (tripId, minutes, delay = 0, trip = {}) => ({
  tripUpdate: {
    trip: { tripId, routeId: '70', startDate: TODAY, ...trip },
    stopTimeUpdates: [
      { stopId: '4088', departure: { time: NOW + minutes * 60, delay: delay * 60 } },
    ],
  },
});

/** One stop device followed read after read: what each read sent, as "live:5". */
function follower({ stop = '4088', source = 'realtime', language = 'en' } = {}) {
  const gladys = createFakeGladys();
  const key = `transit-stop:${stop}`;
  const blueprint = { type: 'transit-stop', key, deviceExternalId: () => key };
  const sent = async (reading) => {
    const before = gladys.sceneEvents.length;
    await publishSceneEvents(gladys, blueprint, 'Stop', reading, language);
    return gladys.sceneEvents
      .slice(before)
      .map(({ data }) => `${data.tracking}:${data.threshold}`)
      .sort();
  };
  return {
    gladys,
    key,
    sent,
    /** The real board, `at` minutes after NOW. */
    async board(at, tracked, timetable) {
      clearRealtimeCache();
      clearTransitousCache();
      restoreFetch();
      stubFetch({
        [FEED]: encodeFeed({ timestamp: NOW + at * 60, entities: tracked }),
        '/v5/stoptimes': stopTimesPayload(NOW_MS, timetable),
      });
      return sent(
        await fetchBoard(
          config,
          { id: stop, routes: [] },
          { source, now: NOW_MS + at * 60_000, mono: 1_000_000 },
        ),
      );
    },
  };
}
/** A board written by hand: one bus, planned at NOW + `planned` minutes. */
const one = (minutes, { tripId = 'A', realtime = true, date = TODAY, planned = 12 } = {}) => ({
  departures: [
    { tripId, date, route: '70', headsign: '', minutes, realtime, scheduled: NOW + planned * 60 },
  ],
  incomplete: null,
});
const of = (kind, events) => events.filter((event) => event.startsWith(`${kind}:`));

test('r2 I1: a late bus, scheduled then tracked, starts each scene once', async () => {
  // Planned in 12 minutes, it leaves its terminus 18 minutes late.
  const { board } = follower();
  const timetable = [
    { minutes: 12, tripId: 'A' },
    { minutes: 300, tripId: 'Z' },
  ];
  const late = [bus('A', 30, 18)];
  const reads = [];
  for (const [at, tracked] of [
    [0, []],
    [4, []],
    [8, []],
    [11, []],
    [14, []],
    [20, late],
    [25, late],
    [29, late],
  ]) {
    reads.push(await board(at, tracked, timetable));
  }
  assert.deepEqual(
    reads.map((events) => of('live', events)),
    [[], [], [], [], [], ['live:10'], ['live:5'], ['live:1', 'live:2', 'live:3']],
  );
  assert.deepEqual(
    reads.map((events) => of('all', events)),
    [[], ['all:10'], ['all:5'], ['all:1', 'all:2', 'all:3'], [], [], [], []],
  );
});

test('r2 I1: an estimate that swings fires a mark once', async () => {
  const { sent } = follower();
  const fired = [];
  for (const minutes of [6, 4, 6, 4]) fired.push(...(await sent(one(minutes))));
  assert.deepEqual(fired, ['all:5', 'live:5']);
});

test('every mark crossed fires; a bus that appears did not approach', async () => {
  const { sent } = follower();
  assert.deepEqual(await sent(one(11)), []);
  assert.deepEqual(await sent(one(4)), ['all:10', 'all:5', 'live:10', 'live:5']);
  // The next bus taking the place of the one that left, or seen near at once.
  assert.deepEqual(await sent(one(9, { tripId: 'B', planned: 30 })), []);
  assert.deepEqual(await sent(one(2, { tripId: 'C', planned: 50 })), []);
  // Nor does one without a trip: it cannot be followed.
  const nameless = { tripId: '', planned: NaN };
  assert.deepEqual(await sent(one(6, nameless)), []);
  assert.deepEqual(await sent(one(4, nameless)), []);
});

test('r2 I1: a light rail station only starts the scenes that count the timetable', async () => {
  const { board, gladys } = follower({ stop: RAIL_STATION, source: 'schedule' });
  const timetable = [
    { minutes: 12, tripId: 'R', stopId: RAIL_STATION, routeId: '20008R', shortName: 'MLR' },
  ];
  assert.deepEqual(await board(0, [], timetable), []);
  assert.deepEqual(await board(4, [], timetable), ['all:10']);
  const [{ data }] = gladys.sceneEvents;
  assert.deepEqual(
    [data.route, data.realtime, data.timing],
    ['Red Line', false, 'scheduled, not tracked'],
  );
});

test('a bus tracked only when it is near starts its scene once', async () => {
  const { sent } = follower();
  assert.deepEqual(await sent(one(6, { realtime: false })), []);
  assert.deepEqual(await sent(one(4, { realtime: false })), ['all:5']);
  assert.deepEqual(await sent(one(4)), ['live:5']);
  assert.deepEqual(await sent(one(3)), ['all:3', 'live:3']);
});

test('a bus whose tracking stops fires nothing on its scheduled time', async () => {
  const { sent } = follower();
  await sent(one(40));
  assert.deepEqual(await sent(one(14, { realtime: false })), []);
  assert.deepEqual(await sent(one(4, { realtime: false })), []);
  assert.deepEqual(await sent(one(14)), ['all:15', 'live:15']);
});

test('the day of service counts: yesterday’s late run and today’s are two buses', async () => {
  const { board } = follower();
  const timetable = [{ minutes: 20, tripId: 'A', date: TODAY }];
  const yesterday = [bus('A', 6, 0, { startDate: YESTERDAY })];
  assert.deepEqual(await board(0, yesterday, timetable), []);
  assert.deepEqual(await board(2, yesterday, timetable), ['all:5', 'live:5']);
  // Today's, tracked in its turn, fires the same mark.
  assert.deepEqual(await board(14, [bus('A', 20)], timetable), ['all:10', 'all:15', 'live:10', 'live:15']); // prettier-ignore
  assert.deepEqual(await board(16, [bus('A', 20)], timetable), ['all:5', 'live:5']);
});

test('two days of the same trip are two buses, one without its day is known by its trip', async () => {
  const { board } = follower();
  const twice = [
    { minutes: 6, tripId: 'A', date: YESTERDAY },
    { minutes: 600, tripId: 'A', date: TODAY },
  ];
  assert.deepEqual(await board(0, [], twice), []);
  assert.deepEqual(await board(2, [], twice), ['all:5']);

  // Not on the board together.
  clearSceneMemory();
  const { sent } = follower();
  for (const [date, planned] of [
    [YESTERDAY, 12],
    [TODAY, 170],
  ]) {
    assert.deepEqual(await sent(one(6, { date, planned })), []);
    assert.deepEqual(await sent(one(4, { date, planned })), ['all:5', 'live:5']);
  }

  // Undated, and without a delay: planned, it seems, at another minute.
  clearSceneMemory();
  await sent(one(6, { realtime: false }));
  assert.deepEqual(await sent(one(4, { realtime: false })), ['all:5']);
  const undated = { ...one(4, { planned: 17 }).departures[0], date: undefined };
  assert.deepEqual(await sent({ departures: [undated] }), ['live:5']);
});

test('a run that comes back under another id is the same bus', async () => {
  // Tracked without its day of service; then under the trip_id of another
  // version of the timetable, planned at the same minute.
  for (const tracked of [bus('A', 14, 2, { startDate: undefined }), bus('new', 14, 2)]) {
    clearSceneMemory();
    const { board } = follower();
    const timetable = [
      { minutes: 12, tripId: 'A' },
      { minutes: 40, tripId: 'B' },
    ];
    assert.deepEqual(await board(0, [], timetable), []);
    assert.deepEqual(await board(8, [], timetable), ['all:10', 'all:5']);
    // Once late, it is off the timetable read again.
    assert.deepEqual(await board(13, [], timetable.slice(1)), []);
    const seen = await board(13.5, [tracked], timetable.slice(1));
    assert.deepEqual(of('live', seen), ['live:1', 'live:10', 'live:2', 'live:3', 'live:5']);
    assert.deepEqual(of('all', seen), ['all:1', 'all:2', 'all:3']);
  }
  // A bus still on the board under its own id is another one, and so is a bus
  // of another minute.
  clearSceneMemory();
  const { sent } = follower();
  const both = (a, b) => ({
    departures: [
      ...one(a, { realtime: false }).departures,
      ...(b === null ? [] : one(b, { tripId: 'B' }).departures),
    ],
  });
  await sent(both(6, null));
  assert.deepEqual(await sent(both(4, 4)), ['all:5']);
  await sent(one(7, { tripId: 'C', planned: 20 }));
  assert.deepEqual(await sent(one(4, { tripId: 'D', planned: 21 })), []);
});

test('a run is forgotten three hours after it was last listed', async (t) => {
  let mono = 1_000_000;
  t.mock.method(performance, 'now', () => mono);
  const { sent } = follower();
  const HOUR = 3_600_000;
  const cross = async () => [...(await sent(one(6))), ...(await sent(one(4)))];
  assert.deepEqual(await cross(), ['all:5', 'live:5']);
  mono += 2 * HOUR;
  assert.deepEqual(await cross(), []);
  mono += 3 * HOUR; // listed two hours after the first time
  assert.deepEqual(await cross(), []);
  mono += 3 * HOUR + 1;
  assert.deepEqual(await cross(), ['all:5', 'live:5']);
});

test('an event Gladys refused is sent at the next read; an outage repeats nothing', async () => {
  const { gladys, key, sent } = follower();
  const accept = gladys.publishSceneEvent;
  await sent(one(6));
  gladys.publishSceneEvent = async () => {
    throw new GladysApiError(503, 'UNAVAILABLE', 'Not now');
  };
  assert.deepEqual(await sent(one(5)), []);
  gladys.publishSceneEvent = accept;
  assert.deepEqual(await sent(one(4)), ['all:5', 'live:5']);

  // Nothing is compared across the hole, nothing sent twice.
  forgetSceneReading(key);
  assert.deepEqual(await sent(one(3)), []);
  await sent(one(6));
  assert.deepEqual(await sent(one(3)), ['all:3', 'live:3']);
});

test('r3 I1: a refused event follows the bus under its new id, then is forgotten', async () => {
  const { gladys, sent } = follower();
  const accept = gladys.publishSceneEvent;
  const refuse = async () => {
    throw new GladysApiError(503, 'UNAVAILABLE', 'Not now');
  };
  await sent(one(6));
  gladys.publishSceneEvent = refuse;
  await sent(one(5));
  gladys.publishSceneEvent = accept;
  const renamed = { tripId: 'new' };
  assert.deepEqual(await sent(one(5, renamed)), ['all:5', 'live:5']);
  // Known under two ids from now on: still one second try.
  gladys.publishSceneEvent = refuse;
  await sent(one(3, renamed));
  gladys.publishSceneEvent = accept;
  assert.deepEqual(await sent(one(3, renamed)), ['all:3', 'live:3']);
  assert.deepEqual(await sent(one(3, renamed)), []);
});

test('the scene is told the stop, the route and how the time is known', async () => {
  for (const [language, timing] of [
    ['en', 'tracked live'],
    ['fr', 'suivi en direct'],
  ]) {
    clearSceneMemory();
    const { gladys, sent } = follower({ language });
    await sent(one(6));
    await sent(one(4));
    assert.deepEqual(
      gladys.sceneEvents,
      ['live', 'all'].map((tracking) => ({
        key: SCENE_TRIGGERS.DEPARTURE_APPROACHING,
        data: {
          stop: 'transit-stop:4088',
          stop_name: 'Stop',
          route: '70',
          threshold: '5',
          tracking,
          minutes: 4,
          realtime: true,
          timing,
        },
      })),
    );
  }
});

test('a run under a new id: neither another route, nor an unnamed one, the closest', async () => {
  const { sent } = follower();
  const board = (...departures) => ({
    departures: departures.map((departure) => ({
      date: TODAY,
      route: '70',
      realtime: false,
      ...departure,
      scheduled: NOW + departure.planned * 60,
    })),
  });
  for (const [before, after] of [
    ['70', '10'],
    ['', ''],
  ]) {
    clearSceneMemory();
    await sent(board({ tripId: 'A', route: before, minutes: 6, planned: 12 }));
    const other = { tripId: 'B', route: after, minutes: 4, planned: 12 };
    assert.deepEqual(await sent(board(other)), [], before);
  }
  // Two days of the same trip, then the one planned now, undated.
  clearSceneMemory();
  const today = { tripId: 'A', minutes: 100, planned: 100 };
  const yesterday = { tripId: 'A', date: YESTERDAY, planned: 6 };
  await sent(board(today, { ...yesterday, minutes: 6 }));
  assert.deepEqual(await sent(board({ ...yesterday, minutes: 4 })), ['all:5']);
  const undated = { ...yesterday, date: undefined, minutes: 3, realtime: true };
  assert.deepEqual(await sent(board(undated)), ['all:3', 'live:3', 'live:5']);
});
