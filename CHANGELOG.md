# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.3] - 2026-12-31

### Fixed

- A short failure of the network no longer empties the devices, nor makes the scenes forget a bus
  on its approach. The devices show 999 or "Unknown" after about 3 minutes, three failed reads in
  a row at least; it was after three failed reads, two minutes when the refresh interval is 60
  seconds. "Departure approaching" forgets the thresholds crossed meanwhile only after 5 minutes
  without a good read.
- "Line status changed" starts, once, for a line that went down or came back while the network was
  not answering, or while its alerts were too old, at the first good read. Such an event was lost
  after three failed reads, or as soon as the alerts were too old.
- Values Gladys refuses (it is restarting) are no longer taken for a failure of the network.

## [0.1.2] - 2026-12-31

### Fixed

- A stop whose timetable is always refused no longer keeps those of the others from being read: it is
  asked again after 5, 10, 20, then 30 minutes, and after a pause the stops refused the least
  go first, however many are in error.
- Line status: a station closed, shut, not served or trains late, under an elevator title, is a notice
  (it could read "Normal"); "Regular Metro Transit service suspended" and a suspension between two
  hours ("between midnight and 4 AM") are notices, not disruptions; all the trains suspended with
  shuttles "replacing the regular service" is a disruption.

### Security

- `ws` 8.23.4 in the lock (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525); the development tools
  updated there too (`npm audit`: 0).

## [0.1.1] - 2026-12-31

### Added

- First version, derived from gladys-london-transit and gladys-halifax-transit
  (the code base shared with the other North American networks).
- Next departures of every bus stop of St. Louis (Missouri and the Illinois
  side), in real time, without any key or account; the timetable at the light
  rail stations.
- The buses that have not left their terminus yet, which the real-time feed does
  not hold, shown from the timetable with a "~": one line per bus, without the
  cancelled trips nor those ending at the stop.
- A list that may miss departures (timetable not answering, route numbers not
  known yet) says so on the summary, the widget and the scene action; an empty
  one is an error, never "no departure".
- Status of the two light rail lines (Red Line, Blue Line) from the service
  alerts: a notice, or a disruption when the words say plainly that the
  trains do not run now (in doubt, a notice; "tonight" counts from 6 PM);
  elevator alerts are left out, unless they name the trains or a line, or tell
  of a delay, a stop skipped or a station closed; `Unknown`
  when the feed is over 10 minutes old.
- Route numbers kept through the service changes: the route list of the agency
  is checked once a day.
- A real-time feed not updated for over 10 minutes, or not dated, shows no
  departure, with a message; a night without any trip shows the timetable.
- A feed withdrawn or refused shows as unknown on the devices, never as the
  last values, and the status line says so.
- The closest stops suggested from the house location; stop search by name or
  number, in the stop list shipped with the image.
- Dashboard widgets, scene triggers and scene actions.
- The "departure approaching" trigger counts the buses tracked live; an option of
  the trigger adds the scheduled departures ("~"), needed for the light rail
  stations. The trigger and the "read the next departures" action both tell the
  scene whether the time is tracked or scheduled. A run starts a scene once per
  number of minutes, never once it has left; an event Gladys refuses is sent once
  more, at the next read.
- A pause per source after a 429, a 5xx or no answer (1 minute doubling up to
  6 hours, `Retry-After` kept), saved in `/data`; the requests sent together that
  fail together count as one failure; bounded response bodies.

[Unreleased]: https://github.com/LM1LC3N7/gladys-st-louis-transit/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/LM1LC3N7/gladys-st-louis-transit/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/LM1LC3N7/gladys-st-louis-transit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-st-louis-transit/releases/tag/v0.1.1
