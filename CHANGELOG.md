# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

### Added

- First version, derived from gladys-london-transit and gladys-halifax-transit
  (the code base shared with the other North American networks).
- Next departures of every bus stop of St. Louis (Missouri and the Illinois
  side), in real time, without any key or account; the timetable at the light
  rail stations.
- Status of the two light rail lines (Red Line, Blue Line) from the service
  alerts: a notice, or a disruption when the title says the service is
  stopped; elevator alerts are left out; `Unknown` when the feed is over 10
  minutes old.
- Route numbers kept through the service changes: the route list of the agency
  is checked once a day.
- A real-time feed not updated for over 10 minutes, or not dated, shows no
  departure, with a message; a night without any trip stays "no departure".
- A feed withdrawn or refused shows as unknown on the devices, never as the
  last values, and the status line says so.
- The closest stops suggested from the house location; stop search by name or
  number, in the stop list shipped with the image.
- Dashboard widgets, scene triggers and scene actions.
- A pause per source after a 429, a 5xx or no answer (1 minute doubling up to
  6 hours, `Retry-After` kept), saved in `/data`; bounded response bodies.

[Unreleased]: https://github.com/LM1LC3N7/gladys-st-louis-transit/commits/main
