# Third-party notices

St. Louis Transit for Gladys (gladys-st-louis-transit)
Copyright 2026 the gladys-st-louis-transit contributors, Apache License 2.0
(see LICENSE).

## Code

This product includes software adapted from:

- gladys-transport-commun-lyonnais
  (https://github.com/prohand/gladys-transport-commun-lyonnais), licensed
  under the Apache License 2.0: src/devices/pollSchedule.js, stateCache.js,
  readings.js, featureRange.js, publish.js, refreshLoop.js, and the
  structure of index.js, src/devices/index.js, src/scenes/ and src/widgets/.
- integration-template-js
  (https://github.com/GladysAssistant/integration-template-js), licensed
  under the Apache License 2.0: the GitHub workflows, the release script, the
  Dockerfile and the lint configuration.
- gladys-london-transit (https://github.com/LM1LC3N7/gladys-london-transit),
  gladys-halifax-transit, gladys-hamilton-transit and their sister
  integrations, licensed under the Apache License 2.0: the rest of the code.

The only runtime dependency, @gladysassistant/integration-sdk, is licensed
under the Apache License 2.0.

## Data

Data: Bi-State Development Agency, provided "as is" and "as available".
Terms: https://www.metrostlouis.org/developer-resources/

This product includes data derived from the static GTFS of the Bi-State
Development Agency (gtfs/stops.json, gtfs/routes.json), redistributed under
the "non-exclusive, limited and revocable rights to use, reproduce, and
redistribute" the data that its terms grant. The agency keeps the title to
the data; the data may change or stop without notice, and the rights may be
revoked. Its use here does not suggest that the agency endorses this
software.

Data sources (not distributed with this software), listed on the developer
resources page:

- static GTFS (https://gtfs.metrostlouis.org/google_transit.zip);
- GTFS-Realtime trip updates and service alerts
  (https://gtfs.metrostlouis.org/StlRealTimeTrips.pb,
  https://gtfs.metrostlouis.org/StlRealTimeAlerts.pb), under the same terms;
- Transitous (https://transitous.org/sources/), community routing service
  built on the agency's timetables and OpenStreetMap
  (© OpenStreetMap contributors, ODbL).

## Trademarks

MetroLink and MetroBus are or may be trademarks of the Bi-State Development
Agency; this integration is unofficial, not affiliated with nor endorsed by
the agency. No logo, trademark or confusingly similar variant is used in the
displayed names; the marks appear only in this notice and in the attribution.
