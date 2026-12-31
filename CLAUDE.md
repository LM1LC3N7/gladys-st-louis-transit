# CLAUDE.md

Guidance for Claude Code (and any other contributor) working in this repository.

## What this project is

An **external Gladys Assistant integration** for the buses and the two light
rail lines of St. Louis (Missouri and the Illinois side), from the open data of
the Bi-State Development Agency. It runs as a Docker container next to a Gladys
instance, talks to Gladys through the official SDK
(`@gladysassistant/integration-sdk`, v0.16), and publishes **read-only**
devices: one per watched stop, one for the status of the two lines.

Unofficial. Data: the static GTFS (shipped as a stop table in `gtfs/`, its
routes read again once a day), the GTFS-Realtime TripUpdates and service alerts
(keyless, HTTPS), and Transitous (directions, timetables). **No key
anywhere. No logo, no brand in any displayed name** (the terms forbid the
trademarks "including any confusingly similar variants"): "St. Louis" is the
city, "MetroLink"/"MetroBus" stay in the trademark notice only and are taken out
of the stop names (`tidyName`; tests forbid them elsewhere).

**Inactive shared code.** No docked bike share here (`NETWORK.bike` is null):
`src/api/bikes.js` and `src/devices/bikeStation.js` stay, unused, to keep the
code identical to the sister repositories, and so do the `stopFeed` and
`lineAlerts` paths of the TTC, the
`stopCodeDigits` padding of MiWay and the JSON alerts of London
(`alertsFormat: 'json'`, `decodeAlertsJson`). `NETWORK.realtime.keyless`
hides every key setting, button and message.

**Design goal: usable by somebody who is not technical.** Nothing to type to
start: the house location (`location: true`) gives the suggested stops, there
is no key, and the connection status line (`src/status.js`) says what to do
next. Keep it that way: every new setting needs a default that works, and
every failure a message that says what to do.

**Sister integrations.** `gladys-halifax-transit` and `gladys-london-transit`
(the base of this one), `gladys-hamilton-transit` (its route table),
`gladys-mississauga-transit`, `gladys-translink`, `gladys-ttc`,
`gladys-calgary-transit`… share this code base, derived from `gladys-stm`
(Montréal). Everything that names the network lives in `src/network.js`, its
data in `gtfs/`, its texts in the manifest and the docs. Added here: the
versions of an archive without `feed_info.txt` compared by their routes
(`sameVersion`), lines matched by route label, the alert words
(`readAlertText`), the board completed with the timetable (`src/api/board.js`).

## Commands

```bash
npm ci
npm test               # node --test --test-timeout=60000, no network access
npm run lint           # eslint
npm run format         # prettier --write .
npm run format:check   # what CI checks
npm run update-stops   # regenerate gtfs/ from the static GTFS (network)
node scripts/mutants.mjs   # mutants of scripts/mutants.json: each must fail the suite
npx github:GladysAssistant/integration-store .   # store admission checks
```

Run `npm test`, `npm run lint` and `npm run format:check` before every commit:
CI (`.github/workflows/ci.yml`) runs the three. The CI minutes are counted:
batch the pushes (one push a day at most, unless asked otherwise).

## Layout

```
index.js                      builds the SDK object, starts src/app.js
src/app.js                    SDK wiring: handlers, lifecycle, status (tested on a fake Gladys)
src/network.js                the network: operator, feeds, lines, attribution, bike share
src/config.js                 defaults, type coercion, watch-list mini-syntax, request estimate
src/configLoader.js           getConfig() on `connected`, tried again until it answers
src/api/http.js               fetch with timeout, User-Agent, pause per source (/data), bounded bodies
src/api/stops.js              the stop table (gtfs/): code → stop_ids, search, nearby, route labels
src/api/gtfsRealtime.js       minimal GTFS-Realtime decoder (watched stops only; alerts)
src/api/realtime.js           operator feeds (key or open): departures, feed caches, errors
src/api/routeTable.js         the route table of the day (archive checked daily, /data)
src/api/gtfsZip.js            bounded ZIP and CSV reading
src/api/lines.js              line status from the service alerts (GTFS-RT or translated JSON)
src/api/bikes.js              bike share GBFS client, per-cycle cache, station search
src/api/transitous.js         Transitous: the timetable of a stop code (cache), descriptions
src/api/board.js              the board of a stop: feed + timetable, one departure per run
src/status.js                 the connection status line: what the user must do next
src/devices/index.js          device registry (typed + suggested + created) + manifest actions
src/devices/suggestions.js    the stops and bike stations closest to the house
src/devices/stop.js           one device per watched stop
src/devices/lineStatus.js     the line status device
src/devices/bikeStation.js    one device per watched bike station
src/devices/pollSchedule.js   drops the poll ticks inside the configured interval
src/devices/stateCache.js     drops the states that did not move since the last read
src/devices/publish.js        publishes only to the features the created device has
src/devices/readings.js       last reading per device, shared with the widgets
src/devices/refreshLoop.js    the container's own ticker over the created devices
src/devices/outage.js         reads failing for 3 minutes: unknown states, status line
src/scenes/triggers.js        scene events, computed from the consecutive polls of a device
src/scenes/actions.js         scene actions: a fresh read handed to the scene
src/widgets/index.js          dashboard widgets
scripts/feed-age.mjs          measures the freshness of the feed (by hand, one night)
scripts/update-stops.mjs      generates gtfs/ from the static GTFS (ZIP + CSV, no dependency)
gtfs/                         the stop table, shipped with the image
test/                         node:test suites; helpers: fake SDK, fetch stub, GTFS-RT encoder, fixtures
docs/en.md, docs/fr.md        user documentation (re-hosted by Gladys)
gladys-assistant-integration.json   the store manifest
```

Keep the separation: `index.js` holds no transit logic, `src/api/` only reads
the sources, `src/devices/` only turns a reading into features, `src/scenes/`
and `src/widgets/` only turn a blueprint's `read` into events, outputs and
cards.

## Data sources: what is known and how

- **Terms** (`www.metrostlouis.org/developer-resources/`, read 2026-12-24):
  "non-exclusive, limited and revocable rights to use, reproduce, and
  redistribute" the data; no trademark; "as is", "as available"; may stop
  without notice; Missouri law. No indemnification clause, no mandatory
  contact.
- **Static GTFS**: `gtfs.metrostlouis.org/google_transit.zip` (3.7 MB, ETag and
  304): 5,215 stops, `stop_code` = `stop_id` (3 to 5 digits), no station
  grouping, 39 stops served by the light rail only; 65 routes, 9,944 trips (2026-12-30); no
  `feed_info.txt`. The archive holds two service periods with different
  route_ids ("20008R", "20010R", "20012R" for the Red Line): match by label.
- **Real time**: `StlRealTimeTrips.pb`, rebuilt about every 60 s, header 10 to
  18 s old. Seen on the evening of 2026-12-23 (Chicago): 71 trips, all known,
  `departure` only. On the morning of 2026-12-30: 110 trips, 8
  cancelled, every route known after the service change of the 28th. **No light
  rail trip** either time. Later that morning: 124 trips running, 15 cancelled
  (no stop, no route_id, listed for the whole day), every one with a
  `start_date`, and none of the trips due to start later: hence `board.js`. A
  running trip lists its stops to the terminus, those behind the bus included (113
  trips of 121 list them all, 120 start with one already served), with their past
  times: "the first stop listed" is not the next stop. Some list each one twice. `time - delay` is the time of the timetable
  (no `delay`: on time, here only). A few trips
  call twice at a stop.
- **Alerts**: `StlRealTimeAlerts.pb`, 33 alerts, no effect, no severity. Bus
  alerts name the route only; light rail ones name both lines and some stops.
  Elevators: title "Out Of Service", the elevator in the description.
- The URLs of the developer page (`www.metrostlouis.org/RealTimeData/…`)
  redirect to the `gtfs.` host used here.
- **The decoder** (`src/api/gtfsRealtime.js`) is the sisters' one,
  cross-checked against `gtfs-realtime-bindings` 2.2.0; the TripProperties
  read is new here. Re-run such a check if you touch the wire-format code.
- **Transitous**: ids are `us-mo-Metro-stlouis_<stop_id>`; the light rail is
  timetable only there too. Trip ids are
  `<service day>_<HH:MM>_us-mo-Metro-stlouis_<trip_id>`: same trip_id and day
  (after midnight too) as the feed. `radius=5&exactRadius=true` keeps the answer
  to the stop asked, else `n` is shared with its neighbours. A trip is not listed
  at its last stop; an unknown stop is a 404. Usage policy: open-source non-commercial, User-Agent with a contact, stay light — keep
  the caches.
- **Politeness** (`src/api/http.js`): every request names the integration;
  a 429, a 5xx or no answer pauses that source (origin + path) for 1 minute
  doubling to 6 hours, never shorter than `Retry-After` (capped at 6 h).
  Requests in flight together that fail together are one failure, and only a
  request sent after a pause lifts it (`order`, `sentAt`: the stops ask
  Transitous side by side);
  pauses run on the monotonic clock and are saved in `/data/pauses.json`
  dated on the wall clock; bodies are read up to 8 MB (errors 64 KB). A feed
  "gone" (404, 410, a web page or an error document in its place whatever
  its Content-Type, a redirect loop past 3 hops, 401/403 of the open feed)
  pauses its source from the third read in a row: 5, 10, 30, then 60 min,
  kept in `/data` with its count, lifted when a feed is served again
  (`recordGone` / `recordHealthy`).
- **Cadence** (`src/devices/pollSchedule.js`, `feedMaxAgeMs`): 60 s at least; a
  tick within a tenth of the interval, at most 5 s, is due (`readFloorMs`:
  60 s -> 55 s); the TripUpdates cache lasts 1 s less (54 s).

## Conventions

- ES modules, Node >= 22, no runtime dependency besides the SDK. Do not add
  one without a strong reason (the 256 MB sandbox is why the GTFS-RT decoder is
  hand-written).
- Prettier decides formatting; ESLint decides the rest.
- Comments explain **why**, in full sentences, in English.
- Every user-visible string in the manifest, actions and widgets is bilingual
  (`{ en, fr }`); text features follow the `language` setting.
- **External ids, feature keys, manifest keys are forever**: Gladys keys the
  devices, their history, the scenes and the dashboards on them. The line ids
  of `src/network.js` (`red`, `blue`) are feature keys.
- **Features follow the core model.** Every feature has a numeric `min` and
  `max` (0/0 for text, `src/devices/featureRange.js`), `read_only` and
  `has_feedback`: Gladys answers HTTP 422 otherwise
  (`test/helpers/coreFeature.js` checks every device kind). Every device
  carries `poll_frequency` and `should_poll: true`: Gladys 5.3 polls them,
  and `src/devices/refreshLoop.js` covers the devices created before.
- **Created devices** are rebuilt from their params (`stop_code`, `routes`,
  `station_id`): never rename those params.
- **Versions belong to the Release workflow**: never edit `version` in
  `package.json` / the manifest, nor the `docker_image` tag, by hand.
- **Changelog**: every user-visible change adds a line under
  `## [Unreleased]` in `CHANGELOG.md`.
- **Never commit a personal stop**: use network landmarks in examples and
  tests (Grand at Magnolia 4088, Civic Center Transit Center 14496, Central West
  End Transit Center 16089, the test house).
- **No `Intl` formatter per call**: each one keeps native memory (forum topic
  11809). None is needed here; one, if ever, lives in a bounded module-level Map.
- Tests never touch the network: `test/helpers/stubFetch.js` routes `fetch`.
  They do read the real `gtfs/` table: a regeneration that drops a landmark
  shows there.

## Roadmap ideas

- Read the light rail in real time if the agency adds it to the TripUpdates
  (`scheduleOnlyRoutes` in `src/network.js`).
- Ask the Transitous team for an explicit OK before the integration gets many
  users (their policy asks to be contacted for heavy use).
- Screenshots in the user documentation.
