// -----------------------------------------------------------------------------
// Measures the freshness of the TripUpdates feed (not part of the image, not
// run by the CI): one line of CSV per read, on the standard output. Meant for
// one night (23:30-04:00 local), to check that the header stays fresh when no
// bus runs: a header older than 10 minutes makes the integration say "no data".
// It stops by itself; Ctrl-C stops it earlier.
// Run: node scripts/feed-age.mjs [minutes, 1-720] [seconds between reads, 30-3600]
//   e.g. node scripts/feed-age.mjs 270 60 > feed-age.csv
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { decodeTripUpdates } from '../src/api/gtfsRealtime.js';
import { readBody, request } from '../src/api/http.js';
import { NETWORK } from '../src/network.js';

function bounded(value, fallback, min, max) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(number)) throw new Error(`"${value}" is not a number`);
  return Math.min(max, Math.max(min, number));
}

// The decoder keeps the stops it is given only: here, every stop of the table.
const table = JSON.parse(readFileSync(new URL('../gtfs/stops.json', import.meta.url), 'utf8'));
const stopIds = table.stops.flatMap((stop) => stop[4]);

const minutes = bounded(process.argv[2], 1, 1, 720);
const interval = bounded(process.argv[3], 60, 30, 3600) * 1000;

/** One read: the age of the header (s), the size, the trips; or the error. */
async function measure() {
  const at = new Date().toISOString();
  try {
    // `request` keeps the pauses asked by the server, as the integration does.
    const response = await request(NETWORK.realtime.tripUpdatesUrl);
    const body = await readBody(response);
    if (!response.ok) return [at, response.status, '', body.length, '', ''];
    const feed = decodeTripUpdates(body, stopIds);
    const trips = new Set(feed.stopTimes.map((stopTime) => stopTime.tripId));
    const age = feed.timestamp ? Math.round(Date.now() / 1000 - feed.timestamp) : '';
    return [at, response.status, age, body.length, trips.size, ''];
  } catch (err) {
    return [at, '', '', '', '', JSON.stringify(err.message)];
  }
}

const end = performance.now() + minutes * 60_000;
console.log('time,status,header_age_s,bytes,trips,error');
for (;;) {
  const started = performance.now();
  console.log((await measure()).join(','));
  const next = started + interval;
  if (next >= end) break;
  await sleep(Math.max(0, next - performance.now()));
}
