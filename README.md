# St. Louis Transit for Gladys

External integration for [Gladys Assistant](https://gladysassistant.com) that
brings the buses and the light rail of St. Louis (Missouri and the Illinois
side) into your smart home, from the open data of the Bi-State Development
Agency:

- **next bus departures in real time** for every stop, completed with the
  timetable for the buses that have not left yet;
- **light rail timetable** at the stations (the real-time feed carries no
  train);
- **status of the two light rail lines** (Red Line and Blue Line), from the
  service alerts.

**Nothing to configure, no key, no account:** the integration reads the
location of the house from Gladys and offers the closest stops in the
Discover tab, named the way people know them ("St. Louis – Central West End
Transit Center (42 → …)").

**Data: Bi-State Development Agency**
([terms](https://www.metrostlouis.org/developer-resources/)), "as is".

**Unofficial**: not affiliated with, nor endorsed by, the Bi-State Development
Agency. MetroLink and MetroBus are or may be trademarks of the agency; no logo
of theirs is used, and no displayed name carries the brand (the terms allow no
trademark, "including any confusingly similar variants", in association with
the data). "St. Louis" in the names is the city.

User documentation: [français](docs/fr.md) · [English](docs/en.md).

## What you get in Gladys

| Kind                  | Content                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| Devices               | one per stop (minutes to wait, route, summary), one for the light rail (status + message of each line) |
| Dashboard widgets     | departures board, light rail status                                                                    |
| Scene triggers        | departure approaching (1–15 min, tracked live by default), line disrupted / restored / notice          |
| Scene actions         | read the next departures of a stop, read the status of a line                                          |
| Configuration buttons | find a stop by name                                                                                    |

Requires Gladys **5.3.0** or later.

## How it works

- **The stop table** (`gtfs/stops.json`, `gtfs/routes.json`) is generated
  from the static GTFS (`gtfs.metrostlouis.org/google_transit.zip`) by
  `npm run update-stops` and ships with the image. It answers the stop search
  and the "near my home" suggestions without any request. The stop number is
  also the stop_id of the feeds.
- **The route table** (`src/api/routeTable.js`): the agency renumbers its
  route_ids at every service change. The archive is checked once a day with a
  conditional request (a 304 when nothing changed) and its routes and trips
  are kept in `/data`, with those of the previous service. Until then a
  departure of an unknown route makes a filtered stop fail, never "no
  departure", and a line `Unknown`, never `Normal`.
- **Departures**: the GTFS-Realtime TripUpdates (`StlRealTimeTrips.pb`, open,
  no key, HTTPS), read once a minute for every watched stop at once. The feed
  is rebuilt about every 60 s: that is the shortest interval. It only holds the
  trips already under way, so the board (`src/api/board.js`) adds the timetable
  of the stop, marked "~", one departure per run (trip_id and day of service);
  a cancelled run never comes back as scheduled. Without the timetable the list
  is said incomplete, and an empty one is an error, not "no departure".
- **Scenes**: "departure approaching" only counts the buses tracked live, unless
  the scene asks for the scheduled departures too: a "~" knows no delay. A light
  rail station, timetable only, never starts it without that option. A run starts a
  scene once per number of minutes, first scheduled then tracked included.
- **Light rail stations**: the feed has no light rail trip, so they show the
  timetable of [Transitous](https://transitous.org/sources/).
- **Line status**: the GTFS-Realtime service alerts
  (`StlRealTimeAlerts.pb`) every 2 minutes. They carry neither effect nor
  severity: an alert naming a line is a notice, a disruption only when its
  words say plainly that the trains do not run now; in doubt, a notice. An
  elevator alert is left out when it names neither the trains nor a line, and tells
  of no delay, no stop skipped, no station closed. A header older
  than 10 minutes makes every line `Unknown`, with the cause as its message (a
  failed read from the third in a row).
- **Stopped feed**: a TripUpdates header over 10 minutes old, missing or in
  the future fails the read with a message (no stale board). A night without
  any trip shows the timetable of the morning.
- **Withdrawn feeds**: the rights are revocable. A 404, a 410, a web page or an
  error document in place of a feed (whatever its Content-Type), a redirect
  loop, or an open feed refused (401, 403) shows as unknown on the devices after
  3 reads and 3 minutes (never the last values) and the status line says so; the
  feed is then read again after 5 minutes, 10, 30, then every hour, until it
  comes back.
- **Politeness**: a User-Agent naming the integration, one read of each feed
  per interval whatever the number of stops, one timetable per stop and half hour, bodies bounded (8 MB), and a
  pause per source after a 429, a 5xx or no answer (1 minute doubling up to
  6 hours, `Retry-After` kept), saved in `/data/pauses.json`.

## Development

```bash
npm install
npm test               # node --test, no network access
npm run lint           # ESLint
npm run format:check   # Prettier, as the CI runs it
npm run update-stops   # regenerate gtfs/ from the static GTFS
node scripts/mutants.mjs   # the mutants of scripts/mutants.json, each must fail a test
npx github:GladysAssistant/integration-store .   # store admission checks
```

The project follows the official
[integration template](https://github.com/GladysAssistant/integration-template-js):
Node 22+, ES modules, the Gladys SDK as the only runtime dependency, a Docker
image published to GHCR by the Release workflow. It shares its code with
[gladys-london-transit](https://github.com/LM1LC3N7/gladys-london-transit),
[gladys-halifax-transit](https://github.com/LM1LC3N7/gladys-halifax-transit),
[gladys-hamilton-transit](https://github.com/LM1LC3N7/gladys-hamilton-transit),
[gladys-stm](https://github.com/LM1LC3N7/gladys-stm) and the other North American
networks: the network lives in `src/network.js`. See [CLAUDE.md](CLAUDE.md)
for the architecture and the conventions.

### Publishing a version

1. In GitHub: **Actions → Release → Run workflow**. It bumps the version
   everywhere, rolls the changelog, tags, builds the multi-arch image
   (`linux/amd64`, `linux/arm64`) and creates the GitHub Release.
2. The first time only: make the GHCR package **public**
   (`github.com/LM1LC3N7/gladys-st-louis-transit/pkgs/container/gladys-st-louis-transit`
   → Package settings → Change visibility). The store refuses an image it
   cannot pull.
3. Add the topic `gladys-assistant-integration` to the repository: the store
   indexer picks the integration up within the hour.

## Data and licences

- Stop list, routes, real time and alerts: published by the Bi-State
  Development Agency on its
  [developer resources page](https://www.metrostlouis.org/developer-resources/),
  which grants "non-exclusive, limited and revocable rights to use, reproduce,
  and redistribute" the data; no trademark of the agency; provided "as is" and
  "as available"; the agency keeps the title; the data may change or stop
  without notice.
- Directions, stop descriptions and timetables: [Transitous](https://transitous.org/sources/)
  (free community service; the integration sends a User-Agent naming it, asks
  about the stops it shows only, and keeps each timetable half an hour).
- Code: Apache License 2.0. Parts of `src/devices/` are adapted from
  [prohand/gladys-transport-commun-lyonnais](https://github.com/prohand/gladys-transport-commun-lyonnais)
  (Apache-2.0), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
