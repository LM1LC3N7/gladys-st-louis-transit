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
- **Board = feed + timetable** (review r1, I1): the feed holds the trips under
  way only. A scheduled departure is one run (trip_id + day of service, a missing
  day matching any). It is left out when the feed predicts, skips or cancels that
  run, or follows it past the stop (the first stop it lists is planned later:
  for a feed that drops the stops served, which this one mostly does not). For a trip_id
  the timetable does not have (sources a version apart): same route, same planned
  minute (`time - delay`). A prediction unknown on both sides stays beside the
  timetable: a doubt shows twice rather than hides a bus.
- **"Departure approaching" waits for a tracked bus** (rule of the lot, review
  r2, I1): a bus late to leave counts down to 0 as "~", goes away, and comes back
  tracked. Same `tracking` field (`live` by default, `all`) and same variables
  (`realtime`, `timing`) as gladys-gdansk-transit. A mark fires once per run
  (trip_id + day of service) and kind of scene; a run that becomes tracked under a
  mark fires it once if it was seen above it as "~". A run coming under another id
  (undated, or a trip_id of another version) is known by its trip, else by its route
  and planned minute. Kept in memory only: a restart forgets it.
- **An event that fails** (rule of the lot, review r3, I1): refused by Gladys
  (`GladysApiError`) or never sent (no connection: the `cause` of "fetch failed"),
  it is tried once more, at the next read, if it is still the lowest mark of a bus
  that has not left. An answer that is lost (`TimeoutError` of the SDK after 15 s,
  connection cut) counts as sent: the scene may have run.
- **One failure for the requests sent together** (review r4, I1): the timetables of
  all the stops are asked side by side; each refusal doubled the pause of
  Transitous, up to 6 hours for ten stops. A failure counts only when its request was
  sent after the last one counted, never shortens a pause, and a good answer lifts
  a pause only when its request was sent after it. Sent before, it leaves the pause
  and puts the count back to one: a stop always refused before the others are
  served paused them for hours. A source down for 40 min still
  keeps a pause of up to about as long after its return.
- **A bus that has left starts nothing** (review r4): the new marks of a jump from 6
  minutes to "gone" are dropped, like the second tries.
- **Logs**: neither the name of the house nor the names of the suggested stops.
- **Terminus**: the last stop of a trip is no departure (the timetable does not
  list it either).
- **Timetable down**: tracked buses and "incomplete list"; empty = error, not "no
  departure". Feed down = error: the timetable alone is no traffic state.
- **Timetable cache**: one request per stop and half hour (100 departures); 5 min
  when under 10 are left; after a refusal 5, 10, 20, then 30 min (30 for a 404), and at
  the end of a pause for a read it held back; kept 6 h at most while it still says
  what comes next.
- **Stops always refused** (review r5, minor 2; the rule of gladys-halifax-transit): the
  pause of Transitous is shared by every stop, so at its end the one refused the least in
  a row goes first (`letsOthersGo`, src/api/transitous.js). A stop held back, then removed,
  is waited for half an hour, once.
- **999**: a board stops at 999 minutes, the value that means "no departure".
- **Light rail = timetable only**: no train in the TripUpdates, nor real time at
  Transitous. The stations are chosen by short name (MLR, MLB).
- **Alert words** (review r1, I2, I3, M3): the alerts have no effect nor severity.
  An alert naming a line is a notice; a disruption when a sentence of its title
  (of its description when the title says nothing) says that the service, the
  trains or a line do not run now. In doubt, a notice: another subject (works,
  single-tracking), one train or the regular timetable only, a date or an hour, a
  return. "Tonight" and "this evening" are now from 18:00 to 03:00 in St. Louis
  (review r2, M1), later the rest of the day or with an hour; "will not operate
  tonight" too, when nothing follows (review r3). An elevator alert is
  the only one left out, and only when it names neither the trains, nor the
  service, nor a line (review r3), and has none of a few words anywhere: delay,
  single track, skip, bypass, not stopping or served, or a closing along with a
  station, a platform or a stop (review r4). "Elevator at Union Station closed" is
  then a notice too: rather one too many than a wrong "Normal". The service counts as
  that of the trains only behind a plain word ("train", "transit", "passenger",
  "the"…) or "at this time": "WiFi service suspended" is a notice. It disrupts when
  another sentence says that the line, not the station, is stopped. A text naming one line
  gives the other a notice at most. Without a route: both lines when it speaks of
  the light rail or the trains, or a notice when it names one of its stations.
- **A run renamed without a `delay`** (review r3): `time - delay` is then the
  predicted time, and a late bus back under another trip_id is not paired: two
  lines on the board, and the `all` scenes start twice. Not here, where a missing
  `delay` means on time (1,458 of 1,459). To be solved before `board.js` goes to
  a network that never sends it (Mississauga, Hamilton, Guelph).
- **Freshness**: the feed is rebuilt every 60 s: logged as late at 5 min, dead at
  10 min (missing or future date too); alerts `Unknown` at 10 min.
- **Minimum interval 60 s**: asking sooner reads the same file.
- **"@" becomes "at"** in the stop names: it opens the route filter in the
  configuration.
- **Archives without `feed_info.txt`** are compared by their routes.
- **No `Intl` formatter** in `src/` nor `index.js` (native memory, forum topic
  11809): checked 2026-12, a test forbids one.
- **Lock**: `npm audit` is at 0, development tools included (2026-12-31).
- **Workflows**: the template's `.github/` is untouched.
- **Tests**: synthetic fixtures only, no real response committed.

## Not checked

- `gi install` was **not** run: the sandbox was unstable at the time.
- The feed at night (does the header keep moving when no bus runs?
  otherwise the stops would fail every night after 10 min). Measure one night:
  `node scripts/feed-age.mjs 270 60 > feed-age.csv` (never left running).
- A skipped stop and a stopped light rail line: none seen.
- Read live three times (2026-12-24 evening, 2026-12-30 twice, two days after a
  service change). The last one, 10:01 in Chicago: the boards of 7 stops over the
  next 2 hours hold as many departures as the static GTFS (84), no trip twice. No
  long run, and no trip seen at the hour when the two sources change version.
- The alert words are tested on made-up titles: the one light rail alert seen is
  a single-tracking.

## Next

- **Elevator alerts still "Normal"** (review r5, minor 4): a station closed without the word
  "station", "platform" or "stop" ("Grand is closed"): the names of the stations are not read.
- Regenerate `gtfs/` (`npm run update-stops`) when stops are added, at the
  latest before 2027-03-14 (end of the calendar).
- Run `scripts/mutants.mjs` again after a change of a guard.

## Next patch

- Line status: an hour given for something else ("suspended since 8 AM, crews on site between 9 and
  11 AM"), or a range in progress, gives a notice, not a disruption (`NOT_NOW`, `src/network.js`).
- At the start, a healthy stop placed after K stops in error waits 2^K - 1 minutes, once
  (`src/api/http.js`): the CHANGELOG says "however many".

Next patch: say in the docs (EN, FR) that after an outage a threshold may start late, and advise {{minutes}} in the message

## Outage after 3 minutes (2026-12-31)

- A failure of about 5 minutes can last 7 for the integration: after an error of the server the
  pauses of `src/api/http.js` are 1, 2, then 4 minutes. The thresholds crossed meanwhile are then
  lost, as before.
