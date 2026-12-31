# St. Louis Transit

The **next bus departures** in real time, the **light rail timetable** and
the **status of the two light rail lines** (Red Line and Blue Line) near your
home in St. Louis (Missouri and the Illinois side), in Gladys.

Unofficial integration: it is not affiliated with, nor endorsed by, the
Bi-State Development Agency. It carries no logo of the agency and no
displayed name carries its brand: the terms of the data allow no trademark of
the agency, "including any confusingly similar variants", in association
with the data. "St. Louis" in the device names is the city.

**Data: Bi-State Development Agency**
([developer resources](https://www.metrostlouis.org/developer-resources/)),
provided "as is". MetroLink and MetroBus are or may be trademarks of the
Bi-State Development Agency; they are named here only to say where the data
comes from.

It was tested against the live feeds of the agency, never in a real home:
tell us on the Gladys forum how it behaves for you.

## Get started in 3 steps

No technical knowledge is needed, and no account: there is **nothing to
create, no key**.

1. **Check the address of your house in Gladys**: _Settings → Houses_. The
   house must have a position on the map. The integration uses it to find the
   stops near you. The position stays in your Gladys.
2. **Install the integration** from the integration catalog, and accept the
   access to the house location. Open its configuration page and press
   **Save**, without filling anything in.
3. Open the **Discover** tab of the integration. The 3 stops closest to your
   home are offered there, with their name and the direction of their routes,
   e.g. "St. Louis – Central West End Transit Center (42 → …)", as well as
   the **St. Louis – Light rail** device. Press **Add** on each one you want.

That's it. You now get the **next departures** at each stop and the status of
the light rail.

The message at the top of the configuration page tells you what to do next.
Once the devices are added, it ends with the attribution of the data.

Device names start with **St. Louis –**, so they are easy to find in the
device list of Gladys. You can rename them freely in Gladys.

### Showing the departures on the dashboard

1. Open the dashboard, then press **Edit**.
2. Add a widget and choose **St. Louis departures**.
3. Choose the stop, then save.

The **Light rail status** widget is added the same way.

Departures tracked in real time are green. Scheduled times carry a **~** and
are grey: "~12 min" means "scheduled in 12 minutes". When something is missing
from the list, the card says it under the departures.

## Where the departures come from

- **Buses**: the real-time predictions of the agency (GTFS-Realtime, open, no
  key, HTTPS), read once a minute for all your stops at once. The agency
  rebuilds them about every minute: one minute is also the shortest interval.
- **Buses not on the road yet**: the real-time feed only holds the buses that
  have already left their first stop. The others come from the **timetable** of
  the stop (grey, with a **~**), read from Transitous every half hour. A bus
  shows once: as soon as it is tracked, its prediction replaces the scheduled
  time. A bus late to leave its first stop goes off the list 30 seconds after its
  scheduled time, and comes back once it is on the road and tracked: the source
  does not say in between that it is late. A trip the agency cancels is taken off the list, and a bus ending its
  trip at your stop is not shown: nobody boards it.
- **If the timetable does not answer**, the tracked buses still show, with
  "(incomplete list)" in the summary. If no tracked bus is coming either, the
  stop fails with a message, never a wrong "no departure".
- **Light rail**: the real-time feed carries no light rail train (checked in
  December 2026). A station served only by the light rail shows the
  **timetable** (grey, with a **~**), from Transitous. Should the agency add
  the trains to its feed, a new version of the integration will read them.
- **Directions and stop descriptions**: the same timetable. Transitous is a free
  community service: only your stops, the suggested ones and those you search
  are asked about.
- **Route numbers**: the agency numbers its routes anew at every service
  change. The integration reads the route list of the current timetable once
  a day (a few bytes when nothing changed) so the routes keep their numbers
  ("70", "12X"). On the day of a change, a route may read
  "?" and a stop filtered on a route may show 999 with "No data right now",
  usually for less than an hour (longer if the agency publishes its new list
  late), never a wrong "no departure".
- **Light rail status**: the service alerts of the agency, read every 2
  minutes.

When the server answers with an error, is overloaded (HTTP 429, 5xx) or does not
answer, the integration leaves it alone for a minute, then 2, 4… up to 6 hours,
or longer if the server asks for it (`Retry-After`, capped at 6 hours). This
pause survives a restart of the integration. One failed read changes nothing on
the devices; after about 3 minutes (3 failed reads in a row at least), they show
999 and an empty route (stops), `Unknown` (lines) and "No data right now" in the
summary, and the status line of the integration says when the next try is, until
the next good read. A line that went down or came back meanwhile starts its
scenes at that read. After more than 5 minutes, “Departure approaching” does not
announce late the thresholds crossed meanwhile.

**The feeds may be withdrawn.** The rights of the agency's terms are "limited
and revocable", and the data may stop without notice. If a feed disappears (HTTP
404 or 410, a web page or an error document served in its place, a redirect
loop) or is refused (HTTP 401 or 403), the devices show 999 / `Unknown` after
about 3 minutes, never the last departures, and the status line says the feed is
gone or refused, with the link to the developer page. The integration then reads
it again after 5 minutes, 10, 30, then once an hour, until it comes back.

**A stopped feed.** If the real-time feed has not been updated for over 10
minutes, or carries no date, no departure is shown and the stops fail with a
message (999 after about 3 minutes): the timetable alone would not say that the
buses are late or cancelled. At night, a feed without any trip is normal: the
stops show the first departures of the morning, as scheduled.

## Watching other stops (work, school…)

1. At the bottom of the configuration page, press **Find a stop**. Type a
   street, a station or the stop number, e.g. "Civic Center" or "Grand
   Magnolia".
2. The answer lists the stops with their number and the direction of their
   routes, e.g. `4088 — Grand at Magnolia SB (70 → …)`.
3. Copy the number (`4088`) in **Stops**, save, then add the stop in the
   **Discover** tab.

Each bay of a transit center has its own number: Civic Center Transit Center
is `249`, `7653`, `7852`, `14496` and `15707`, each with its routes. A light
rail station has a number of its own too (`10622` for Civic Center Station).

### Going further

The **Stops** field accepts several numbers separated by commas, a route
filter after `@` and a name after `:`.

| Entry                 | Meaning                              |
| --------------------- | ------------------------------------ |
| `4088`                | every route calling at stop 4088     |
| `4088@70`             | route 70 only                        |
| `14496@10\|30`        | routes 10 and 30                     |
| `4088@70:Bus to work` | route 70, displayed as "Bus to work" |
| `10622`               | Civic Center Station (light rail)    |

Routes are named by their number, as signed: `70`, `12X`. The light rail
lines are `Red Line` and `Blue Line`.

## What each device holds

**Stop:**

- **Next departure**, **Departure 2**…: the minutes to wait, tracked or
  scheduled (a number cannot carry the "~": the summary does). 999 means no
  departure in the next 16 hours, or no data right now: the summary tells which.
- **Next departure route**…: the route ("70", "Red Line"), "?" when its number
  is not known yet.
- **Next departures**: a summary, e.g. `70 3 min · 10 ~11 min`, "~" marking a
  scheduled time.

**Light rail:** for each line (Red Line, Blue Line), a **status** (`Normal`,
`Disrupted`, `Notice` or `Unknown`) and the **message** of the alert. The
alerts of the agency carry neither effect nor severity, and name the stations
as well as the lines (single-tracking, a station closed, a shuttle bus). So:

- an alert naming a line is a **notice** for that line, with its text;
- it is a **disruption** only when its title (its description, when the title
  says nothing or is about an elevator) says plainly that the trains do not run now: "Red Line service
  suspended", "trains not running", "no service"…;
- in doubt it stays a **notice**: something else is suspended (works,
  single-tracking, fare checks, the WiFi or another service), one train is cancelled, only the regular
  timetable is suspended, it is for the weekend or at a given hour, or the service
  is back;
- "tonight" and "this evening" are read with the time in St. Louis: a notice
  until 6 PM, a disruption from 6 PM to 3 AM ("not operating tonight", "will not
  operate tonight");
- when the text names one line only, the other gets a notice at most;
- an alert about an **elevator or an escalator** is left out, unless it names the
  trains, the service or a line, whatever it says of them, or tells of a delay, a
  single track, a stop skipped, or a station or platform closed: then it is a
  notice too, even when only the elevator turns out to be concerned;
- an alert naming no route counts for both lines when it speaks of the light
  rail, of the trains or of one of its stations; the others are ignored;
- `Unknown`: the alerts feed is more than 10 minutes old (its message says
  so), an alert names a route the current timetable does not know yet, or the
  feed has not been read for a while.

## Scenes

**Triggers:**

- **Departure approaching**: a departure gets under 1, 2, 3, 5, 10 or 15 minutes.
  Example: "when the 70 is 5 minutes away, turn the hall light on".
  - **Departures that count**: "Tracked live only", the initial setting, starts
    the scene for a tracked bus only. "Also scheduled, not tracked" counts the
    times marked **~** too: the scene may then start for a bus that comes much
    later. A bus already seen live only counts by its tracked time.
  - **A light rail station never starts this scene with the initial setting**: it
    only has the timetable. Choose "Also scheduled, not tracked" for it.
  - A run starts the scene once for a given number of minutes, even when its time
    swings, or when it is first scheduled, then tracked (restarting the
    integration or changing its configuration forgets it). If Gladys refuses the
    event, it is sent once more, at the next read, if it still holds: not for a bus
    that has left, got later again, or is already under a lower number of minutes.
  - A bus that has already left never starts the scene, even when the integration had
    not read it in between (a bus 6 minutes away, then gone at the next read).
  - **Route**: write it exactly as the board shows it, capitals included (`70`,
    `12X`, `Red Line`). "red line" or "12x" never starts the scene.
  - Close to the first stop of a route, a bus is often tracked only when it is
    already under the number of minutes you chose: the scene then starts at that
    moment, if the bus was on the list before, as scheduled, further away.
  - The scene gets the stop, the route, the minutes, **Tracked live** (yes/no) and
    **Tracked or scheduled** (in words).
- **Line status changed**: a line is disrupted, gets back to normal, or
  receives a notice. Example: "if the Red Line is disrupted, send me a
  message".

**Actions:**

- **Read the next departures**: e.g. a message every morning "Your 70 comes
  in {{minutes}} minutes ({{timing}})". It gives the first departure even when it
  is only scheduled: **Tracked live** and **Tracked or scheduled** say so,
  **Following one tracked live** says it for the one after. The action fails, rather than answer "0 departure",
  when the route asked for may be missing from an incomplete list.
- **Read a line status**: returns the status, the message and `normal` (true
  or false).

## Troubleshooting

| Message or symptom                                                         | What to do                                                                                                                                                                  |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "set the address of your house"                                            | _Settings → Houses_: place the house on the map, then save the configuration of the integration again.                                                                      |
| "Gladys did not share the location of your house"                          | Reinstall the integration and accept the location access, or type stop numbers.                                                                                             |
| Nothing in the Discover tab                                                | Read the message of the configuration page: it says what is missing.                                                                                                        |
| "Stop … is not in the St. Louis stop list"                                 | Check the number. A brand new stop comes with the next version of the integration.                                                                                          |
| "St. Louis did not answer well lately: next try in …"                      | Nothing to do: the integration tries again by itself at that time; the devices show 999 / `Unknown`.                                                                        |
| "The St. Louis open data feed is gone"                                     | The agency withdrew or moved the feed: watch the updates of this integration.                                                                                               |
| "The St. Louis open data server refuses the feed"                          | The agency restricted the access to the feed: watch the updates of this integration.                                                                                        |
| "…route numbers not known yet (new service)"                               | A service change: nothing to do, it usually clears within an hour.                                                                                                          |
| "…has not been updated for … min"                                          | The agency's feed has stopped: nothing to do, the devices come back with it.                                                                                                |
| "(incomplete list)", "The timetable service (Transitous) is not answering" | Nothing to do: the tracked buses still show. The timetable is asked again after 5 minutes, then ever later while the failure lasts (6 hours at most), also after a restart. |
| A stop stays at 999                                                        | No departure in the next 16 hours, or a route filter matching no route of the stop.                                                                                         |
| The "Departure approaching" scene does not start                           | The bus was not tracked live (**~**), or it is a light rail station: see **Departures that count**. Or the **Route** is not written as on the board (`12X`, not `12x`).     |

## Privacy, data and licences

- The house location is only used to look the nearby stops up, in the stop
  list shipped with the integration: it is sent nowhere.
- Transitous receives the numbers of the stops it is asked about (yours, the
  suggested ones and the results of a search), nothing else.
- Data: the static GTFS (the stop list, updated with every version, and the
  route list read once a day), the real time and the service alerts,
  published by the Bi-State Development Agency on its
  [developer resources page](https://www.metrostlouis.org/developer-resources/),
  which grants "non-exclusive, limited and revocable rights to use,
  reproduce, and redistribute" the data, "as is" and "as available"; the
  agency keeps the title to the data.
- MetroLink and MetroBus are or may be trademarks of the Bi-State
  Development Agency; this integration is unofficial, not affiliated with nor
  endorsed by the agency.
- Directions, stop descriptions and timetables:
  [Transitous](https://transitous.org/sources/), a free community service.
- Integration code: Apache 2.0 licence.
