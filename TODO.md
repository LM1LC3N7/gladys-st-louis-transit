# TODO

## Decisions

- **Version 0.1.0** set by hand in package.json, the lock, the manifest and
  `docker_image` (first release; the Release workflow takes over after).
- **Base**: gladys-halifax-transit, itself from gladys-london-transit (the
  neighbour named by the lot) with later fixes, plus the route table of
  gladys-hamilton-transit. The template's dead code is removed.
- **Terms re-read 2026-12-24**
  (https://www.metrostlouis.org/developer-resources/): "non-exclusive, limited
  and revocable rights to use, reproduce, and redistribute" the data. No
  indemnification clause, no mandatory contact. No trademark, "including any
  confusingly similar variants", without approval; "as is"; may stop without
  notice. Hence: no logo, no brand in the displayed names (the word is taken out
  of the stop names too), and a withdrawal that shows.
- **Name** "St. Louis Transit", device prefix "St. Louis – ".
- **Cover without a logo**, colours of its own: the terms allow no trademark.
- **Lines** `red` and `blue`, matched by route label: the route_ids change at
  every service change. A route_id no table knows makes them `Unknown`.
- **Light rail = timetable only**: no train in the TripUpdates, nor real time at
  Transitous. The stations are chosen by short name (MLR, MLB).
- **Alert words**: the alerts have no effect nor severity. An alert naming a line
  is a notice; a disruption when its title (the description when the title says
  nothing) says the service is stopped, unless it says it is back. Elevator
  alerts are left out. An alert without a route counts for both lines when it
  speaks of the light rail; one with neither is ignored.
- **Freshness**: the feed is rebuilt every 60 s: logged as late at 5 min, dead at
  10 min (missing or future date too); alerts `Unknown` at 10 min.
- **Minimum interval 60 s**: asking sooner reads the same file.
- **"@" becomes "at"** in the stop names: it opens the route filter in the
  configuration.
- **Archives without `feed_info.txt`** are compared by their routes.
- **No `Intl` formatter** in `src/` nor `index.js` (native memory, forum topic
  11809): checked 2026-12, a test forbids one.
- **Lock**: `npm audit --omit=dev` is at 0. The full `npm audit` lists advisories
  of development tools only (eslint and its dependencies), not in the image;
  left alone, only `ws` was meant to move.
- **Workflows**: the template's `.github/` is untouched.
- **Tests**: synthetic fixtures only, no real response committed.

## Not checked

- `gi install` was **not** run: the sandbox was unstable at the time.
- The feed at night (does the header keep moving when no bus runs?
  otherwise the stops would fail every night after 10 min). Measure one night:
  `node scripts/feed-age.mjs 270 60 > feed-age.csv` (never left running).
- A skipped stop and a stopped light rail line: none seen.
- Read live twice (2026-12-24 evening, 2026-12-30 morning, two days after a
  service change): every route known, 8 cancelled trips left out. No long run.

## Next

- Regenerate `gtfs/` (`npm run update-stops`) when stops are added, at the
  latest before 2027-03-14 (end of the calendar).
- Run `scripts/mutants.mjs` again after a change of a guard.
