// -----------------------------------------------------------------------------
// Scene triggers (computed between two polls) and scene actions.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from './helpers/fakeGladys.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';
import { alertsFeed, lineAlert, stopTimesPayload } from './helpers/fixtures.js';
import { encodeFeed } from './helpers/gtfsRealtimeEncoder.js';
import { normalizeConfig } from '../src/config.js';
import { pollDevice } from '../src/devices/index.js';
import { clearPollSchedule } from '../src/devices/pollSchedule.js';
import { clearStateCache } from '../src/devices/stateCache.js';
import { clearReadings } from '../src/devices/readings.js';
import {
  bikeStationEvents,
  clearSceneMemory,
  lineEvents,
  publishSceneEvents,
  SCENE_TRIGGERS,
} from '../src/scenes/triggers.js';
import { SCENE_ACTIONS } from '../src/scenes/actions.js';
import { clearRealtimeCache } from '../src/api/realtime.js';
import { LINE_STATUS } from '../src/api/lines.js';
import { clearTransitousCache } from '../src/api/transitous.js';
import { NETWORK } from '../src/network.js';

const TRIP_UPDATES_PATH = new URL(NETWORK.realtime.tripUpdatesUrl).pathname;
const ALERTS_PATH = new URL(NETWORK.realtime.alertsUrl).pathname;

const config = normalizeConfig({ stops: '4088', language: 'fr' });

beforeEach(() => {
  clearTransitousCache();
  clearPollSchedule();
  clearStateCache();
  clearReadings();
  clearSceneMemory();
  clearRealtimeCache();
});
afterEach(() => restoreFetch());

test('line events: one per line whose status changed, unknown is a hole', () => {
  const lines = (statuses) =>
    Object.entries(statuses).map(([id, status]) => ({
      id,
      status,
      message: '',
      name: { en: id, fr: id },
    }));
  const { NORMAL, DISRUPTED, NOTICE, UNKNOWN } = LINE_STATUS;
  assert.deepEqual(
    lineEvents(
      { lines: lines({ 1: NORMAL, 2: DISRUPTED, 4: NORMAL, 5: DISRUPTED }) },
      { lines: lines({ 1: DISRUPTED, 2: NORMAL, 4: NOTICE, 5: UNKNOWN }) },
    ).map(({ line, event }) => [line.id, event]),
    [
      ['1', 'disrupted'],
      ['2', 'restored'],
      ['4', 'notice'],
    ],
  );
});

test('a station leaving and coming back to the feed is one event each way', () => {
  const live = { bikes: 3, docks: 4, installed: true };
  const removed = { bikes: 0, docks: 0, installed: false, absent: true };
  assert.deepEqual(bikeStationEvents(live, removed), ['out_of_service']);
  assert.deepEqual(bikeStationEvents(removed, removed), []);
  assert.deepEqual(bikeStationEvents(removed, live), ['back_in_service']);
  // Already out of service before it was removed: nothing new to announce.
  assert.deepEqual(bikeStationEvents({ ...live, installed: false }, removed), []);
});

test('bike station events', () => {
  assert.deepEqual(bikeStationEvents({ bikes: 2, docks: 0 }, { bikes: 0, docks: 2 }), [
    'no_bike',
    'docks_back',
  ]);
  assert.deepEqual(bikeStationEvents({ installed: true }, { installed: false }), [
    'out_of_service',
  ]);
  assert.deepEqual(bikeStationEvents({}, { bikes: 0 }), []);
});

test('the departure trigger carries the stop device and the threshold as a string', async () => {
  const gladys = createFakeGladys();
  const now = Math.floor(Date.now() / 1000);
  const feedAt = (seconds) =>
    encodeFeed({
      timestamp: now,
      entities: [
        {
          tripUpdate: {
            trip: { tripId: 'T1', routeId: '70' },
            stopTimeUpdates: [{ stopId: '4088', departure: { time: now + seconds } }],
          },
        },
      ],
    });
  stubFetch({ [TRIP_UPDATES_PATH]: feedAt(7 * 60 + 30) });
  await pollDevice(gladys, { external_id: 'transit-stop:4088' }, config);
  restoreFetch();
  stubFetch({ [TRIP_UPDATES_PATH]: feedAt(4 * 60 + 30) });
  clearPollSchedule();
  clearRealtimeCache();
  await pollDevice(gladys, { external_id: 'transit-stop:4088' }, config);

  assert.deepEqual(
    gladys.sceneEvents,
    ['live', 'all'].map((tracking) => ({
      key: SCENE_TRIGGERS.DEPARTURE_APPROACHING,
      data: {
        stop: 'transit-stop:4088',
        stop_name: 'St. Louis – Grand at Magnolia SB',
        route: '70',
        threshold: '5',
        tracking,
        minutes: 4,
        realtime: true,
        timing: 'suivi en direct',
      },
    })),
  );
});

test('a route nobody names yet reads "?" in the event, as on the device', async () => {
  const gladys = createFakeGladys();
  const key = 'transit-stop:4088';
  const blueprint = { type: 'transit-stop', key, deviceExternalId: () => key };
  for (const minutes of [6, 4]) {
    const departures = [{ tripId: 'A', route: '', minutes, realtime: true }];
    await publishSceneEvents(gladys, blueprint, 'Stop', { departures }, 'en');
  }
  assert.equal(gladys.sceneEvents[0].data.route, '?');
});

test('scene action get_next_departures reads now and filters by route', async () => {
  const now = Math.floor(Date.now() / 1000);
  stubFetch({
    [TRIP_UPDATES_PATH]: encodeFeed({
      timestamp: now,
      entities: [
        {
          tripUpdate: {
            trip: { tripId: 'A', routeId: '10' },
            stopTimeUpdates: [{ stopId: '4088', departure: { time: now + 90 } }],
          },
        },
        {
          tripUpdate: {
            trip: { tripId: 'B', routeId: '70' },
            stopTimeUpdates: [{ stopId: '4088', departure: { time: now + 400 } }],
          },
        },
      ],
    }),
  });
  const outputs = await SCENE_ACTIONS.get_next_departures(createFakeGladys(), {
    // "070" reads as the 70.
    fields: { stop: 'transit-stop:4088', route: '070' },
    config,
  });
  assert.deepEqual(outputs, {
    route: '70',
    minutes: 6,
    realtime: true,
    timing: 'suivi en direct',
    following_minutes: null,
    following_realtime: null,
    summary: '70 6 min',
    count: 1,
  });
});

test('r2 I1: scene action get_next_departures says which times are only scheduled', async () => {
  const now = Date.now();
  const tracked = (minutes) => ({
    tripUpdate: {
      trip: { tripId: 'A', routeId: '70' },
      stopTimeUpdates: [
        { stopId: '4088', departure: { time: Math.floor(now / 1000) + minutes * 60 } },
      ],
    },
  });
  const run = async (entities, timetable, language = 'fr') => {
    clearRealtimeCache();
    clearTransitousCache();
    restoreFetch();
    stubFetch({
      [TRIP_UPDATES_PATH]: encodeFeed({ timestamp: Math.floor(now / 1000), entities }),
      '/v5/stoptimes': stopTimesPayload(now, timetable),
    });
    const { realtime, timing, following_realtime } = await SCENE_ACTIONS.get_next_departures(
      createFakeGladys(),
      { fields: { stop: 'transit-stop:4088' }, config: { ...config, language } },
    );
    return [realtime, timing, following_realtime];
  };
  const planned = [{ minutes: 10, tripId: 'B' }];
  assert.deepEqual(await run([tracked(20)], planned), [false, 'prévu, non suivi', true]);
  assert.deepEqual(await run([tracked(5)], planned, 'en'), [true, 'tracked live', false]);
  assert.deepEqual(await run([], []), [null, '', null]);
});

test('scene action: a route not found on a list that may miss it fails, never "0"', async () => {
  const now = Math.floor(Date.now() / 1000);
  const board = (routeId) =>
    encodeFeed({
      timestamp: now,
      entities: [
        {
          tripUpdate: {
            trip: { tripId: 'A', routeId },
            stopTimeUpdates: [{ stopId: '4088', departure: { time: now + 90 } }],
          },
        },
      ],
    });
  const run = (route) => {
    clearRealtimeCache();
    clearTransitousCache();
    return SCENE_ACTIONS.get_next_departures(createFakeGladys(), {
      fields: { stop: 'transit-stop:4088', route },
      config,
    });
  };
  // Everything is known: the 70 has no departure.
  stubFetch({ [TRIP_UPDATES_PATH]: board('10') });
  assert.equal((await run('70')).count, 0);
  // The only bus has no name yet: it may be the 70.
  restoreFetch();
  stubFetch({ [TRIP_UPDATES_PATH]: board('99999') });
  await assert.rejects(run('70'), /route numbers are not known/);
  const all = await run('');
  assert.equal(all.route, '?');
  assert.equal(all.summary, '? 1 min');
  // The timetable is missing: the 70 may be on it.
  restoreFetch();
  stubFetch({ [TRIP_UPDATES_PATH]: board('10'), '/v5/stoptimes': { status: 503, body: '' } });
  await assert.rejects(run('70'), /timetable \(Transitous\) is not answering/);
  assert.equal((await run('10')).summary, '10 1 min (liste incomplète)');
});

test('the line trigger fires on the second poll, never on the first', async () => {
  const gladys = createFakeGladys();
  stubFetch({ [ALERTS_PATH]: alertsFeed([]) });
  await pollDevice(gladys, { external_id: 'transit-lines:network' }, config);
  assert.deepEqual(gladys.sceneEvents, []);

  restoreFetch();
  stubFetch({ [ALERTS_PATH]: alertsFeed([lineAlert('blue', 'No service downtown.')]) });
  clearPollSchedule();
  await pollDevice(gladys, { external_id: 'transit-lines:network' }, config);
  assert.equal(gladys.sceneEvents.length, 1);
  assert.equal(gladys.sceneEvents[0].key, SCENE_TRIGGERS.LINE_STATUS_CHANGED);
  assert.deepEqual(gladys.sceneEvents[0].data, {
    line: 'blue',
    line_name: 'Ligne bleue',
    event: 'disrupted',
    message: 'No service downtown.',
  });
});

test('scene action get_line_status', async () => {
  stubFetch({ [ALERTS_PATH]: alertsFeed([lineAlert('red')]) });
  const outputs = await SCENE_ACTIONS.get_line_status(createFakeGladys(), {
    fields: { line: 'red' },
    config,
  });
  assert.equal(outputs.line_name, 'Ligne rouge');
  assert.equal(outputs.status, 'disrupted');
  assert.equal(outputs.status_label, 'Perturbé');
  assert.equal(outputs.normal, false);

  await assert.rejects(
    SCENE_ACTIONS.get_line_status(createFakeGladys(), {
      fields: { line: 'red' },
      config: normalizeConfig({ watch_lines: false }),
    }),
    /lines are not watched/,
  );
});
