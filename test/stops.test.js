// -----------------------------------------------------------------------------
// The stop table (gtfs/) and the script that generates it.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  fold,
  normalizeRoute,
  routeLabel,
  searchStops,
  stopByCode,
  stopsNear,
} from '../src/api/stops.js';
import { buildRoutes, buildStops, stopsServedOnlyBy } from '../scripts/update-stops.mjs';
import { parseCsv, zipEntries } from '../src/api/gtfsZip.js';
import { labelOfRoute as gtfsRouteLabel } from '../src/api/routeTable.js';
import { NETWORK, tidyName } from '../src/network.js';

test('a stop code gives its name, its position and its GTFS stop_ids', () => {
  const stop = stopByCode('4088');
  assert.equal(stop.name, 'Grand at Magnolia SB');
  assert.deepEqual(stop.ids, ['4088']);
  assert.deepEqual(stop.query, ['4088']);
  assert.equal(stop.scheduleOnly, false);
  // The stop numbers have three to five digits, never padded.
  assert.equal(stopByCode('249').name, 'Civic Center Transit Center');
  assert.equal(stopByCode('16089').name, 'Central West End Transit Center');
  assert.equal(stopByCode(' 16089 '), stopByCode('16089'));
  assert.equal(stopByCode('04088'), null);
  assert.equal(stopByCode('12a'), null);
  assert.equal(stopByCode('00000'), null);
});

test('the light rail stations show the timetable, the bus bays the real time', () => {
  // The real-time feed has no light rail trip: a station served by the light
  // rail only is marked, and its board comes from the timetable.
  const station = stopByCode('10634');
  assert.equal(station.name, 'Lambert Airport Terminal 1 Station');
  assert.equal(station.scheduleOnly, true);
  assert.equal(stopByCode('10622').scheduleOnly, true);
  assert.equal(stopByCode('14496').scheduleOnly, false);
});

test('the stops only the light rail serves are found by its short names', () => {
  const trips = 'route_id,trip_id\n20008R,R1\n20010B,B1\n19972,X1\n';
  const times =
    'trip_id,arrival_time,departure_time,stop_id\nR1,1:00,1:00,A\nB1,1:00,1:00,A\n' +
    'R1,1:05,1:05,SHARED\nX1,1:05,1:05,SHARED\nX1,1:09,1:09,BUS\n';
  const { scheduleOnlyRoutes } = NETWORK.gtfs;
  const routes = [
    { route_id: '20008R', route_short_name: 'MLR' },
    { route_id: '20010B', route_short_name: 'MLB' },
    { route_id: '19972', route_short_name: '70' },
  ];
  const ids = routes.filter(scheduleOnlyRoutes).map((route) => route.route_id);
  assert.deepEqual(ids, ['20008R', '20010B']);
  assert.deepEqual([...stopsServedOnlyBy(trips, times, ids)], ['A']);
});

test('route ids become the labels riders use', () => {
  assert.equal(routeLabel('70'), '70');
  assert.equal(routeLabel('12X'), '12X');
  // The route_ids change at every service change; both periods are known.
  assert.equal(routeLabel('19972'), '70');
  for (const id of ['20008R', '20010R', 'MLR']) assert.equal(routeLabel(id), 'Red Line', id);
  for (const id of ['20008B', '20010B', 'MLB']) assert.equal(routeLabel(id), 'Blue Line', id);
  assert.equal(routeLabel('nope'), null);
  assert.equal(routeLabel(''), null);
  assert.equal(normalizeRoute(' 029 '), '29');
  assert.equal(normalizeRoute('0'), '0');
  assert.equal(normalizeRoute('45a'), '45A');
  assert.equal(gtfsRouteLabel({ route_id: '20008R', route_short_name: 'MLR' }), 'Red Line');
  assert.equal(gtfsRouteLabel({ route_id: '20006', route_short_name: '12X' }), '12X');
});

test('the stops near a point come closest first, within the radius', () => {
  // Central West End Transit Center.
  const near = stopsNear({ lat: 38.6359, lon: -90.2605 }, 350);
  assert.ok(near.length > 1);
  assert.ok(near.every((stop) => stop.distance <= 350));
  assert.deepEqual(
    near.map((stop) => stop.distance),
    [...near.map((stop) => stop.distance)].sort((a, b) => a - b),
  );
  assert.equal(near[0].code, '16089');
});

test('the search matches every word of the query, or the code itself', () => {
  // The bays of a transit center share a name, not a code.
  const codes = searchStops('civic center transit').map((stop) => stop.code);
  assert.ok(codes.includes('14496') && codes.includes('7852'), codes.join());
  assert.equal(searchStops('4088')[0].code, '4088');
  assert.deepEqual(searchStops('   '), []);
  assert.equal(fold('Côte-des-Neiges'), 'cote des neiges');
});

test('the feed names, in capitals, read in mixed case and without the brand', () => {
  for (const [raw, shown] of [
    ['25TH STREET @ SALISBURY SB', '25th Street at Salisbury SB'],
    ['5TH & MISSOURI METROLINK STATION', '5th & Missouri Station'],
    ['UNION STATION METROLINK STATION', 'Union Station'],
    ['GRAND METROBUS LOOP', 'Grand Loop'],
    ['LAMBERT AIRPORT TERMINAL #1 STATION', 'Lambert Airport Terminal 1 Station'],
    ['MCKNIGHT @ GANNON NB', 'McKnight at Gannon NB'],
    ['MO BAPTIST HOSP', 'Mo Baptist Hospital'],
    ['UMSL SOUTH STA', 'UMSL South Station'],
    ['OFALLON @ MAIN EB', 'O’Fallon at Main EB'],
    ['CLAYTON @ I', 'Clayton at I'],
    // A name already in mixed case is the operator's choice.
    ['Akerley Blvd At Civic 75', 'Akerley Blvd at Civic 75'],
    ['', ''],
  ]) {
    assert.equal(tidyName(raw), shown, raw);
  }
  assert.equal(tidyName(undefined), '');
  // A hostile name is cut before the regular expressions run.
  const started = performance.now();
  assert.ok(tidyName(`A${' '.repeat(100_000)}B @ `.repeat(3)).length <= 200);
  assert.ok(performance.now() - started < 300, 'quadratic regex');
});

test('the shipped stop table: no brand, no "@", every stop placed in the region', async () => {
  const { readFileSync } = await import('node:fs');
  const { stops } = JSON.parse(
    readFileSync(new URL('../gtfs/stops.json', import.meta.url), 'utf8'),
  );
  assert.ok(stops.length > 4_000, `${stops.length} stops`);
  for (const [code, name, lat, lon] of stops) {
    assert.doesNotMatch(name, /metro\s*(?:link|bus)|@|#|\s{2}/i, code);
    assert.match(code, /^\d{3,5}$/);
    assert.ok(lat > 38 && lat < 39.2 && lon > -91 && lon < -89.5, `${code} ${lat} ${lon}`);
  }
});

test('the CSV parser handles quotes, commas in fields and a byte order mark', () => {
  const rows = parseCsv('﻿stop_id,stop_name\r\n1,"Main St, ""North"""\n2,Plain\n');
  assert.deepEqual(
    rows.map((row) => ({ ...row })),
    [
      { stop_id: '1', stop_name: 'Main St, "North"' },
      { stop_id: '2', stop_name: 'Plain' },
    ],
  );
});

test('the stop table groups the platforms of a station under its code', () => {
  const rows = parseCsv(
    [
      'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station',
      'S,3009,RIDEAU,45.4262,-75.6917,1,',
      'A,3009,RIDEAU A,45.4261,-75.6916,0,S',
      'B,3009,RIDEAU B,45.4263,-75.6918,0,S',
      'E,,RIDEAU ENTRANCE,45.4263,-75.6918,2,S',
      'X,0513,WOODROFFE / STRANDHERD,45.27,-75.75,0,',
      'Y,0513,STRANDHERD / WOODROFFE,45.27,-75.75,0,',
      'Z,,NO CODE,45,-75,0,',
    ].join('\n'),
  );
  const stops = buildStops(rows, (row) => row.stop_name);
  assert.deepEqual(stops, [
    ['0513', 'WOODROFFE / STRANDHERD', 45.27, -75.75, ['X', 'Y'], ['X', 'Y']],
    ['3009', 'RIDEAU', 45.4262, -75.6917, ['S', 'A', 'B'], ['S']],
  ]);
  assert.equal(gtfsRouteLabel({ route_id: '1', route_short_name: '099' }), '99');
  // A network versioning its route_ids (ETS): the short name maps too.
  assert.deepEqual(
    buildRoutes([
      { route_id: '201-20786', route_short_name: '201' },
      { route_id: '201-20801', route_short_name: '201' },
      { route_id: '7', route_short_name: '7' },
    ]),
    { 7: '7', 201: '201', '201-20786': '201', '201-20801': '201' },
  );
  assert.equal(
    gtfsRouteLabel({ route_id: '2', route_short_name: '', route_long_name: 'Expo Line' }),
    'Expo Line',
  );
});

test('the ZIP reader finds a deflated file in an archive', () => {
  const name = Buffer.from('stops.txt');
  const content = Buffer.from('stop_id\n1\n');
  const data = deflateRawSync(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const centralOffset = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  const zip = Buffer.concat([local, name, data, central, name, end]);
  const entries = zipEntries(zip);
  assert.equal(entries.get('stops.txt')().toString(), 'stop_id\n1\n');
  assert.throws(() => zipEntries(Buffer.alloc(40)), /Not a ZIP/);
});

test('the terms of the data travel with the data and every text', async () => {
  const { readFileSync } = await import('node:fs');
  const url = NETWORK.gtfs.termsUrl;
  assert.equal(url, 'https://www.metrostlouis.org/developer-resources/');
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const path of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(read(path).includes(url), `${path} lacks the terms URL`);
  }
  for (const path of ['gtfs/stops.json', 'gtfs/routes.json']) {
    assert.equal(JSON.parse(read(path)).terms, url, `${path} lacks the terms field`);
  }
  assert.ok(read('scripts/update-stops.mjs').includes('NETWORK.gtfs.termsUrl'));
});
