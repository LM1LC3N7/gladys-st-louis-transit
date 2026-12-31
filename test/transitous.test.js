// -----------------------------------------------------------------------------
// Transitous client: the timetable of a stop code, its cache, route labels,
// descriptions.
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearTransitousCache,
  DESCRIPTION_MAX_MS,
  describeStop,
  formatRoutes,
  gtfsId,
  knownStop,
  serviceDate,
  tidyHeadsign,
  timetableOf,
  TIMETABLE_COUNT,
  TIMETABLE_MAX_MS,
  TIMETABLE_REFRESH_MS,
  TIMETABLE_RETRY_MS,
  TransitousError,
} from '../src/api/transitous.js';
import { distanceMeters, stopByCode } from '../src/api/stops.js';
import { clearPauses, setHttpClock } from '../src/api/http.js';
import { stopTimesPayload } from './helpers/fixtures.js';
import { NETWORK } from '../src/network.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';

const HOME = { lat: 38.6359, lon: -90.2605 };
const NOW = Date.UTC(2026, 9, 11, 16, 0, 0);
/** `count` departures, one every `every` minutes. */
const every = (minutes, count) =>
  Array.from({ length: count }, (_, index) => ({ minutes: (index + 1) * minutes }));
const at = (ms) => ({ mono: 1_000_000 + ms, now: NOW + ms });

beforeEach(() => clearTransitousCache());
afterEach(() => {
  restoreFetch();
  setHttpClock();
  clearPauses();
});

test('Transitous ids give back the GTFS ids', () => {
  assert.equal(gtfsId('us-mo-Metro-stlouis_7852'), '7852');
  assert.equal(gtfsId('20261011_08:32_us-mo-Metro-stlouis_76051039'), '76051039');
  assert.equal(gtfsId(undefined), '');
  // The day of service, also when the trip leaves after midnight.
  assert.equal(serviceDate('20261230_24:22_us-mo-Metro-stlouis_1'), '20261230');
  assert.equal(serviceDate('us-mo-Metro-stlouis_1'), undefined);
  assert.equal(serviceDate(undefined), undefined);
});

test('a stop code is asked by its GTFS id, itself only, with a User-Agent', async () => {
  const calls = stubFetch({ '/v5/stoptimes': { stopTimes: [] } });
  await timetableOf('4088', at(0));
  // Without the radius, Transitous fills its answer with the stops around.
  assert.match(calls[0].url, /stopId=us-mo-Metro-stlouis_4088&n=100&radius=5&exactRadius=true$/);
  assert.match(calls[0].headers['User-Agent'], /^gladys-st-louis-transit\/.*github\.com/);
  await timetableOf('7852', at(0));
  assert.match(calls[1].url, /stopId=us-mo-Metro-stlouis_7852&/);
  await assert.rejects(timetableOf('00000', at(0)), TransitousError);
  assert.equal(calls.length, 2);
});

test('the timetable: planned times, route labels, other bays and termini dropped', async () => {
  stubFetch({
    '/v5/stoptimes': stopTimesPayload(NOW, [
      { minutes: 9, cancelled: true },
      { minutes: 3 },
      // The planned time, not the one Transitous predicts.
      { minutes: 7, routeId: '10', shortName: '10', headsign: 'Downtown', delayMinutes: 2 },
      { minutes: 8, stopId: '5833' },
      { minutes: 10, pickupType: 'NOT_ALLOWED' },
      // A route the table does not know: the short name, without its zeros.
      { minutes: 11, routeId: 'new', shortName: '0R5', headsign: 'Mount Royal U' },
      // The light rail after a service change: named by its short name.
      { minutes: 12, routeId: '29999R', shortName: 'MLR', headsign: 'Lambert' },
      { minutes: 13, routeId: 'bare', shortName: '', headsign: 'Somewhere' },
    ]),
  });
  const { departures, failing } = await timetableOf('4088', at(0));
  assert.equal(failing, false);
  assert.deepEqual(
    departures.map(({ route, scheduled, cancelled }) => [
      route,
      (scheduled - NOW / 1000) / 60,
      cancelled,
    ]),
    [
      ['70', 3, false],
      ['10', 7, false],
      ['70', 9, true],
      ['R5', 11, false],
      ['Red Line', 12, false],
      ['', 13, false],
    ],
  );
  assert.equal(departures[0].tripId, 'T1');
  assert.equal(departures[0].date, '20261011');
});

test('an answer without a list, or for another stop, is an error, not an empty timetable', async () => {
  for (const [body, why] of [
    [{ error: 'no stop' }, /without a list/],
    [{}, /without a list/],
    [stopTimesPayload(NOW, [{ minutes: 3, stopId: '5833' }]), /another stop/],
  ]) {
    clearTransitousCache();
    stubFetch({ '/v5/stoptimes': body });
    await assert.rejects(timetableOf('4088', at(0)), (err) => {
      assert.ok(err instanceof TransitousError);
      assert.match(err.message, why);
      assert.match(err.userMessage.en, /timetable service/);
      assert.match(err.userMessage.fr, /horaires/);
      return true;
    });
  }
});

test('a timetable is read every half hour, and served while it is read again', async () => {
  const payload = stopTimesPayload(NOW, every(10, 60));
  const calls = stubFetch({ '/v5/stoptimes': payload });
  await timetableOf('4088', at(0));
  await timetableOf('4088', at(TIMETABLE_REFRESH_MS - 1));
  assert.equal(calls.length, 1);
  // Due: the read goes on behind, the caller does not wait for it.
  restoreFetch();
  let answer;
  let asked = 0;
  globalThis.fetch = () => {
    asked += 1;
    return new Promise((resolve) => (answer = resolve));
  };
  const served = await timetableOf('4088', at(TIMETABLE_REFRESH_MS));
  assert.equal(served.departures.length, 60);
  // One read at a time.
  await timetableOf('4088', at(TIMETABLE_REFRESH_MS * 3));
  assert.equal(asked, 1);
  answer(new Response(JSON.stringify(payload)));
});

test('a timetable running out is read again after 5 minutes, a complete one is not', async () => {
  // Full (more follows), and 9 departures left after 91 minutes.
  const full = stopTimesPayload(NOW, every(1, TIMETABLE_COUNT));
  const late = { mono: 1_000_000 + TIMETABLE_RETRY_MS, now: NOW + 92 * 60_000 };
  let calls = stubFetch({ '/v5/stoptimes': full });
  await timetableOf('4088', at(0));
  await timetableOf('4088', { ...late, mono: late.mono - 1 });
  assert.equal(calls.length, 1);
  await timetableOf('4088', { ...late, now: NOW + 80 * 60_000 });
  assert.equal(calls.length, 1, 'enough left');
  await timetableOf('4088', late);
  assert.equal(calls.length, 2);
  // Three departures and no more: nothing to gain by asking again.
  clearTransitousCache();
  calls = stubFetch({ '/v5/stoptimes': stopTimesPayload(NOW, every(60, 3)) });
  await timetableOf('4088', at(0));
  await timetableOf('4088', at(TIMETABLE_RETRY_MS));
  assert.equal(calls.length, 1);
});

test('Transitous down: the last timetable serves while it says what comes next', async () => {
  stubFetch({ '/v5/stoptimes': stopTimesPayload(NOW, every(10, 60)) });
  await timetableOf('4088', at(0));
  restoreFetch();
  // An unreadable answer: a 503 would pause the source (src/api/http.js).
  const calls = stubFetch({ '/v5/stoptimes': {} });
  await timetableOf('4088', at(TIMETABLE_REFRESH_MS));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const stale = await timetableOf('4088', at(TIMETABLE_REFRESH_MS + 1000));
  assert.equal(stale.departures.length, 60);
  assert.equal(stale.failing, true);
  // Asked again after 5 minutes, not sooner.
  assert.equal(calls.length, 1);
  await timetableOf('4088', at(TIMETABLE_REFRESH_MS + TIMETABLE_RETRY_MS));
  assert.equal(calls.length, 2);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Past 6 hours, dropped, although it lists 10 hours.
  await assert.rejects(timetableOf('4088', at(TIMETABLE_MAX_MS)), TransitousError);
});

test('a timetable that has run out is unknown; an empty one is a stop not served', async () => {
  stubFetch({ '/v5/stoptimes': stopTimesPayload(NOW, [{ minutes: 2 }]) });
  await timetableOf('4088', at(0));
  await assert.rejects(timetableOf('4088', at(3 * 60_000)), /run out/);
  clearTransitousCache();
  stubFetch({ '/v5/stoptimes': { stopTimes: [] } });
  await timetableOf('4088', at(0));
  assert.deepEqual(await timetableOf('4088', at(3 * 60_000)), { departures: [], failing: false });
});

test('headsigns lose the route they repeat', () => {
  assert.equal(tidyHeadsign('3 Main/To Marine Dr Station', '3'), 'Main/To Marine Dr Station');
  assert.equal(tidyHeadsign('Canada Line To YVR-Airport', 'Canada Line'), 'YVR-Airport');
  assert.equal(tidyHeadsign('Mount Royal U', '29'), 'Mount Royal U');
  assert.equal(tidyHeadsign('29', '29'), '29');
  assert.equal(tidyHeadsign('Hospital ~ Hôpital', '45'), 'Hospital / Hôpital');
  assert.equal(tidyHeadsign('East - 114 Queens Quay East towards Carlaw', '114'), 'Carlaw');
  // ETS repeats the route: "9 Southgate". Capitals stay (no title casing).
  assert.equal(tidyHeadsign('9 Southgate', '9'), 'Southgate');
  assert.equal(tidyHeadsign('360 Lewis Farms Super Express', '360'), 'Lewis Farms Super Express');
  // St. Louis headsigns (2026-12-24), in capitals, the route name first on some.
  assert.equal(tidyHeadsign('CASEYVILLE - TO FAIRVIEW HGTS TC', '12X'), 'Fairview Heights TC');
  assert.equal(tidyHeadsign('Downtown', '29'), 'Downtown');
});

test('a stop description comes from its timetable, and survives a failed refresh', async () => {
  const calls = stubFetch({
    '/v5/stoptimes': stopTimesPayload(NOW, [
      { minutes: 1, routeId: '10', shortName: '10', headsign: 'Downtown | Macewan' },
      { minutes: 2 },
      { minutes: 3 },
    ]),
  });
  const description = await describeStop('4088', at(0));
  assert.equal(formatRoutes(description), '10 → Downtown | Macewan, 70 → Downtown');
  assert.equal(description.name, 'Grand at Magnolia SB');
  // The trips seen at the stop name the route of a bare real-time prediction.
  assert.deepEqual(description.trips.get('T0'), { route: '10', headsign: 'Downtown | Macewan' });
  // The board and the description share one read.
  await timetableOf('4088', at(1000));
  assert.equal(calls.length, 1);
  assert.equal(knownStop('4088'), description);

  restoreFetch();
  const down = stubFetch({ '/v5/stoptimes': { status: 503, body: 'down' } });
  // Where the routes go is good for a day.
  assert.equal(await describeStop('4088', at(DESCRIPTION_MAX_MS - 1)), description);
  assert.equal(down.length, 0);
  assert.equal(await describeStop('4088', at(DESCRIPTION_MAX_MS)), description);
  assert.equal(down.length, 1);
  assert.equal(await describeStop('00000', at(0)), null);
});

test('a route serving both directions lists both', async () => {
  stubFetch({
    '/v5/stoptimes': stopTimesPayload(NOW, [
      { minutes: 1, headsign: 'West' },
      { minutes: 2, headsign: 'East' },
      { minutes: 3, headsign: 'West' },
    ]),
  });
  assert.equal(formatRoutes(await describeStop('4088', at(0))), '70 → West/East');
});

test('distances', () => {
  assert.equal(distanceMeters(HOME, HOME), 0);
  const oneKmNorth = { lat: HOME.lat + 1 / 111.2, lon: HOME.lon };
  assert.ok(Math.abs(distanceMeters(HOME, oneKmNorth) - 1000) < 5);
});

test('the headsign hook keeps the destination, in mixed case, without the brand', () => {
  assert.equal(typeof NETWORK.tidyHeadsign, 'function');
  for (const [raw, shown] of [
    ['CASEYVILLE - TO FAIRVIEW HGTS TC', 'Fairview Heights TC'],
    ['RED LINE TO CIVIC CENTER', 'Civic Center'],
    ['TO CIVIC CENTER', 'Civic Center'],
    ['TO SO COUNTY', 'South County'],
    ['TO MO BAPTIST HOSP', 'Missouri Baptist Hospital'],
    ['GRAND METROLINK STATION', 'Grand Station'],
    // The word "to" inside a word, or at the end, opens no destination.
    ['TOWN AND COUNTRY', 'Town and Country'],
    ['Downtown', 'Downtown'],
    ['', ''],
  ]) {
    assert.equal(NETWORK.tidyHeadsign(raw), shown, raw);
  }
  assert.equal(NETWORK.tidyHeadsign(undefined), '');
  assert.equal(tidyHeadsign('W Mall', ''), 'W Mall');
  assert.equal(tidyHeadsign('', '10'), '');
});

test('a hostile headsign is cut and read in linear time', () => {
  const hostile = `a${' '.repeat(80_000)}b`;
  const started = performance.now();
  const value = tidyHeadsign(hostile, '10');
  assert.ok(performance.now() - started < 300, 'quadratic regex');
  assert.ok(value.length <= 200);
  assert.equal(tidyHeadsign(`x${' '.repeat(1000)}~ y`, '').length <= 200, true);
});

test('the timetable ages on the monotonic clock, never on the wall clock', async () => {
  const calls = stubFetch({ '/v5/stoptimes': stopTimesPayload(NOW, every(60, 90)) });
  await timetableOf('4088', { mono: 5_000_000, now: NOW });
  // A wall clock jumping a day ahead ages nothing.
  await timetableOf('4088', { mono: 5_001_000, now: NOW + 86_400_000 });
  assert.equal(calls.length, 1);
  // A time before the recorded one is stale, never fresh.
  await timetableOf('4088', { mono: 4_000_000, now: NOW });
  assert.equal(calls.length, 2);
  await timetableOf('4088', { mono: 4_002_000, now: NOW });
  assert.equal(calls.length, 2);
});

// --- Stops Transitous always refuses ------------------------------------------------

const MINUTE = 60_000;
const down = { status: 500, body: '' };
/** Five light rail stations, asked in this order. */
const STATIONS = ['10599', '10600', '10601', '10602', '10603'];

test('a failed timetable is asked again after 5 minutes, an unknown stop after half an hour', async () => {
  for (const [status, wait] of [
    [500, TIMETABLE_RETRY_MS],
    [404, TIMETABLE_REFRESH_MS],
  ]) {
    clearTransitousCache();
    const calls = stubFetch({ '/v5/stoptimes': { status, body: '' } });
    await assert.rejects(timetableOf('4088', at(0)), (err) => err.status === status);
    clearPauses();
    await assert.rejects(timetableOf('4088', at(wait - 1)), TransitousError);
    assert.equal(calls.length, 1, `${status}`);
    await assert.rejects(timetableOf('4088', at(wait)), TransitousError);
    assert.equal(calls.length, 2, `${status}`);
  }
});

/** Several stops asked one after the other, as the refresh loop does. */
function everyStop(codes, answer) {
  let minute = 0;
  const codeOf = (url) => {
    const id = gtfsId(new URL(url).searchParams.get('stopId'));
    return codes.find((code) => stopByCode(code).query.includes(id));
  };
  const calls = stubFetch({
    '/v5/stoptimes': (url) => {
      const code = codeOf(url);
      const [stopId] = stopByCode(code).ids;
      return answer(code, minute) ?? stopTimesPayload(NOW, [{ minutes: 2000, stopId }]);
    },
  });
  setHttpClock({ monotonic: () => 1_000_000 + minute * MINUTE });
  return {
    /** @returns {Promise<{ known: string[], asked: string[] }>} */
    async at(next) {
      minute = next;
      const before = calls.length;
      const known = [];
      for (const code of codes) {
        await timetableOf(code, at(minute * MINUTE)).then(
          () => known.push(code),
          () => {},
        );
      }
      await new Promise((resolve) => setImmediate(resolve));
      return { known, asked: calls.slice(before).map(({ url }) => codeOf(url)) };
    },
  };
}

for (const broken of [1, 3]) {
  test(`${broken} station(s) always refused, first in the list: the others are read all the same`, async () => {
    const refused = STATIONS.slice(0, broken);
    const good = STATIONS.slice(broken);
    const stops = everyStop(STATIONS, (code) => (refused.includes(code) ? down : undefined));
    const reads = Object.fromEntries(STATIONS.map((code) => [code, 0]));
    for (let minute = 0; minute <= 360; minute += 1) {
      const { known, asked } = await stops.at(minute);
      for (const code of asked) reads[code] += 1;
      if (minute >= 10) assert.deepEqual(known, good, `minute ${minute}`);
    }
    // One read per half hour, as without any error; the refused ones are still tried.
    for (const code of good) assert.ok(reads[code] >= 11, `${code}: ${reads[code]}`);
    for (const code of refused) assert.ok(reads[code] >= 8, `${code}: ${reads[code]}`);
  });
}

test('after a failure of everything, the stations refused for good go last', async () => {
  const refused = STATIONS.slice(0, 2);
  const good = STATIONS.slice(2);
  for (const step of [1, 5, 10]) {
    clearTransitousCache();
    clearPauses();
    const stops = everyStop(STATIONS, (code, minute) =>
      (minute >= 100 && minute < 340) || refused.includes(code) ? down : undefined,
    );
    for (let minute = 0; minute <= 900; minute += step) {
      const { known } = await stops.at(minute);
      // Those known before the failure stay known for 6 hours.
      if (minute >= 100) assert.deepEqual(known, good, `every ${step} min, minute ${minute}`);
    }
  }
});

test('a stop nobody asks about any more keeps no other waiting', async () => {
  const codes = STATIONS.slice(0, 2);
  const stops = everyStop(codes, () => down);
  // The first one is refused, the second held back by the pause, then removed.
  assert.deepEqual((await stops.at(0)).asked, [codes[0]]);
  codes.pop();
  const asked = [];
  for (let minute = 1; minute <= 40; minute += 1) {
    if ((await stops.at(minute)).asked.length > 0) asked.push(minute);
  }
  // Half an hour lost, once.
  assert.deepEqual(asked, [30, 40]);
});

test('a stop answered at last starts again from 5 minutes', async () => {
  let answer = down;
  const stops = everyStop(STATIONS.slice(0, 1), () => answer);
  const asked = async (...minutes) => {
    const list = [];
    for (const minute of minutes) if ((await stops.at(minute)).asked.length > 0) list.push(minute);
    return list;
  };
  assert.deepEqual(await asked(0, 4.9, 5, 14.9, 15), [0, 5, 15]);
  answer = undefined;
  assert.deepEqual(await asked(34.9, 35), [35]);
  answer = down;
  assert.deepEqual(await asked(65, 69.9, 70), [65, 70]);
});
