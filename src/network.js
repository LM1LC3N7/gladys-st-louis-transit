// -----------------------------------------------------------------------------
// The transit network this integration serves: the buses and the two light rail
// lines of St. Louis (Missouri and the Illinois side), from the open data of
// the Bi-State Development Agency.
//
// Everything that names the operator, its feeds or its lines lives here, so
// the rest of the code reads "the network", "the bike share", "the lines" —
// and the sister integrations (Halifax, London, Hamilton, TransLink, TTC,
// Calgary Transit…) differ from this one by this file, their gtfs/ folder and
// their texts, not by their logic.
//
// No displayed name carries the operator's brand: the terms of the data allow
// no trademark of the agency, "including any confusingly similar variants", in
// association with the data. "St. Louis" is the city; "Red Line" and "Blue
// Line" are the plain names of the two lines; the word "MetroLink" is taken
// out of the station names (test/manifest.test.js, test/stops.test.js).
// -----------------------------------------------------------------------------

/**
 * The open data server of the agency: static GTFS and GTFS-Realtime feeds, no
 * key, HTTPS (checked 2026-12-24). The addresses printed on its developer page
 * (www.metrostlouis.org/RealTimeData/…) redirect here.
 */
const FEEDS = 'https://gtfs.metrostlouis.org';

/** The words of the feed kept in capitals: directions, acronyms. */
const CAPITALS =
  /\b(?:Nb|Sb|Eb|Wb|Tc|Umsl|Stlcc|Jjk|Ml|Lhb|Slu|Swic|Ssm|Us|Ii|Iii|Rr|Fa|Ne|Thf|Rhl|[A-Z]|\d+[a-z])\b/g;

/** The abbreviations of the feed that read better whole. */
const WORDS = new Map([
  ['Hgts', 'Heights'],
  ['Hghts', 'Heights'],
  ['Hts', 'Heights'],
  ['Sta', 'Station'],
  ['Hosp', 'Hospital'],
  ['Plz', 'Plaza'],
  ['Ctr', 'Center'],
  ['Sq', 'Square'],
  ['Ofallon', 'O’Fallon'],
  ['Debaliviere', 'DeBaliviere'],
]);

/** The longest name read: the longest of the feed has 71 characters. */
const MAX_NAME = 120;

/**
 * A name of the feed, all in capitals ("25TH STREET @ SALISBURY SB"), as
 * riders read it: "25th Street at Salisbury SB". The agency's brand is taken
 * out ("5TH & MISSOURI METROLINK STATION" → "5th & Missouri Station"). The
 * "@" becomes "at": in the stops field of the configuration, "@" opens the
 * route filter. A name already in mixed case keeps its case.
 * @param {string} text
 */
export function tidyName(text) {
  let value = String(text ?? '')
    .slice(0, MAX_NAME)
    .replace(/\bmetro(?:link|bus)\b/gi, ' ')
    .replace(/#\s?(?=\d)/g, '')
    .replace(/@/g, ' at ')
    .replace(/\s+/g, ' ')
    // "UNION STATION METROLINK STATION", its brand taken out.
    .replace(/\bstation station\b/gi, 'STATION')
    .trim();
  const letters = value.replace(/ at /g, ' ');
  if (!/[a-z]/.test(letters)) {
    value = value
      .toLowerCase()
      .replace(
        /(^|[\s/(&.-]|\bo['’])(\p{L})/gu,
        (_, before, letter) => before + letter.toUpperCase(),
      )
      .replace(/\bMc([a-z]{3,})/g, (_, rest) => `Mc${rest[0].toUpperCase()}${rest.slice(1)}`)
      .replace(CAPITALS, (word) => word.toUpperCase());
  }
  return value
    .replace(/\b\p{L}+\b/gu, (word) => WORDS.get(word) ?? word)
    .replace(/ (At|And|Via|Only|To)(?= |$)/g, (word) => word.toLowerCase());
}

/**
 * The destination of a headsign: the agency writes the route name first on
 * some of them ("CASEYVILLE - TO FAIRVIEW HGTS TC", "RED LINE TO CIVIC
 * CENTER"), and the board already shows the route: "Fairview Heights TC".
 * @param {string} text
 */
export function headsignOf(text) {
  const value = String(text ?? '')
    .slice(0, MAX_NAME)
    .replace(/\s+/g, ' ')
    .trim();
  const upper = value.toUpperCase();
  const at = upper.lastIndexOf(' TO ');
  const destination = at === -1 ? value.replace(/^to /i, '') : value.slice(at + 4);
  return tidyName(
    destination
      // "MO" is Missouri (the avenue, the hospital), "SO COUNTY" the south.
      .replace(/\bMO\b/g, 'MISSOURI')
      .replace(/\bSO COUNTY\b/g, 'SOUTH COUNTY')
      .replace(/ ?- ?/g, (dash) => (dash.length > 1 ? ' - ' : '-')),
  );
}

/** The longest alert text read before tidying: the message is cut at 500 anyway. */
const MAX_ALERT_TEXT = 2_000;

/**
 * An alert text of the feed, its lines joined by CR LF ("Elevator out of
 * service.\r\nEast Riverfront Station Eastbound"), read as one line.
 * @param {unknown} text
 */
export function flattenAlertText(text) {
  return String(text ?? '')
    .slice(0, MAX_ALERT_TEXT)
    .replace(/\s+/g, ' ')
    .trim();
}

/** The titles that say nothing alone ("Out Of Service"): the description does. */
const GENERIC_TITLE =
  /^(?:out of service|service (?:alert|notice|change|advisory)|stop closure|detour|reroute|notice|alert)[.!]?$/i;

/**
 * The words of an alert that stops a line. The alerts of the feed carry no
 * effect nor severity (33 of 33 on 2026-12-24): only the title can say "no
 * service". "Out of service" is not one of them: it is what the agency writes
 * of an elevator.
 */
const SERVICE_STOPPED =
  /\b(?:suspend(?:ed|s)|suspension|cancel(?:l?ed|lations?)|not (?:running|operating)|not (?:run|operate)|shut ?down|halted|no (?:(?:metrolink|light|rail|train|red|blue|line|and|or) ){0,5}service)\b/i;

/**
 * The words of a service back ("MetroLink Resumes Service to Lambert Airport
 * Terminal #1"). "Will resume", "expected to resume" are not: the line is
 * still stopped.
 */
const SERVICE_BACK =
  /\b(?:resum(?:es|ed)|has resumed|restored|reopen(?:s|ed)|no longer|back to normal|lifted|has ended)\b/i;

const ELEVATOR = /\b(?:elevator|escalator)s?\b/i;

/** The short names of the light rail in the GTFS, as riders read them. */
const RAIL_LABELS = new Map([
  ['MLR', 'Red Line'],
  ['MLB', 'Blue Line'],
]);

export const NETWORK = {
  /** The city, as riders call the network (never the operator's brand). */
  operator: 'St. Louis',
  /** The device names start with it: "St. Louis – Civic Center Station". */
  stopPrefix: 'St. Louis – ',
  /** The language of the texts when the user did not choose one. */
  defaultLanguage: 'en',
  /** Stop numbers have three to five digits ("249", "10622"), never padded. */
  stopCodeDigits: null,
  /** The headsigns come in capitals, but `tidyHeadsign` handles their case. */
  titleCaseHeadsigns: false,
  tidyHeadsign: headsignOf,

  /**
   * The static GTFS the stop table (gtfs/stops.json, gtfs/routes.json) is
   * generated from, by `npm run update-stops`; also read at run time for its
   * routes and trips only (src/api/routeTable.js): the agency numbers its
   * route_ids anew at every service change.
   */
  gtfs: {
    url: `${FEEDS}/google_transit.zip`,
    // The terms the redistributed stop table stays under; written into gtfs/*.json.
    termsUrl: 'https://www.metrostlouis.org/developer-resources/',
    stopName: (row) => tidyName(row.stop_name),
    // Every stop of the feed is a stop of the network.
    keepStop: () => true,
    // The light rail is not in the TripUpdates (none of the 71 trips of
    // 2026-12-24, 02:21 UTC): its stations show the timetable. Named by their
    // short names, their route_ids change ("20008R", "20010R").
    scheduleOnlyRoutes: (route) => ['MLR', 'MLB'].includes(route.route_short_name),
    // The short names are the numbers riders read ("70", "12X"); the two
    // light rail lines are "MLR" and "MLB" in the GTFS.
    routeLabel: (route) => RAIL_LABELS.get(route.route_short_name) ?? null,
  },

  /** Transitous ids are the GTFS ids behind this prefix: `us-mo-Metro-stlouis_10622`. */
  transitousPrefix: 'us-mo-Metro-stlouis_',

  /**
   * The real time, open: no key, no account. The GTFS-Realtime TripUpdates
   * use the stop_ids, trip_ids and route_ids of the static GTFS.
   *
   * The rights are "limited and revocable" and the data may "cease" without
   * notice: a feed withdrawn (404, 410, a web page in its place) shows on the
   * devices as unknown, never as old values.
   */
  realtime: {
    keyless: true,
    keyLabel: null,
    portal: 'https://www.metrostlouis.org/developer-resources/',
    tripUpdatesUrl: `${FEEDS}/StlRealTimeTrips.pb`,
    alertsUrl: `${FEEDS}/StlRealTimeAlerts.pb`,
    /**
     * Whether an alert says that the service is stopped. Every light rail alert
     * names its routes AND some stops ("Union Station and Civic Center Stations
     * Single-Track"): it is a notice for the line, unless its title says this.
     * @param {string} title
     */
    stopsService: (title) => SERVICE_STOPPED.test(title) && !SERVICE_BACK.test(title),
    /**
     * Whether an alert is about a station's equipment, not about the line.
     * @param {string} title
     */
    isAccessibility: (title) => ELEVATOR.test(title),
    /**
     * Whether an alert that names no route is about the light rail.
     * @param {string} text
     */
    namesLines: (text) => /\b(?:metrolink|light rail|red line|blue line)\b/i.test(text),
    /**
     * The request of one feed: nothing to add.
     * @param {string} url
     */
    authorize: (url) => ({ url, headers: {} }),
    /**
     * A title that says nothing alone gives way to the description; every text
     * is flattened to one line.
     * @param {{ timestamp: number, alerts: object[] }} feed
     */
    tidyAlerts: (feed) => ({
      ...feed,
      alerts: feed.alerts.map((alert) => {
        const flat = (texts) =>
          (texts ?? [])
            .map((entry) => ({ ...entry, text: flattenAlertText(entry?.text) }))
            .filter((entry) => entry.text);
        const titles = flat(alert.headerText);
        const descriptions = flat(alert.descriptionText);
        const generic = titles.every((entry) => GENERIC_TITLE.test(entry.text));
        return {
          ...alert,
          headerText: generic && descriptions.length > 0 ? descriptions : titles,
          descriptionText: descriptions,
        };
      }),
    }),
  },

  /**
   * The two light rail lines, whose alerts make the "lines" device. `routes`
   * are the labels of `gtfs.routeLabel`: the route_ids change at every service
   * change. The `id` keys are forever: Gladys keys the features, the history
   * and the scenes on them.
   */
  lines: [
    { id: 'red', routes: ['Red Line'], name: { en: 'Red Line', fr: 'Ligne rouge' } },
    { id: 'blue', routes: ['Blue Line'], name: { en: 'Blue Line', fr: 'Ligne bleue' } },
  ],
  /** "Light rail" in the device and widget names. */
  linesName: { en: 'Light rail', fr: 'Métro léger' },

  /**
   * The source of the data, shown on the status line whenever the data is, and
   * in the docs, the README and the notices. The agency keeps the title to
   * the data; it is named as the source, not as a brand.
   */
  attribution: {
    en: 'Data: Bi-State Development Agency (https://www.metrostlouis.org/developer-resources/), as is.',
    fr: 'Données : Bi-State Development Agency (https://www.metrostlouis.org/developer-resources/), en l’état.',
  },

  /** No docked bike share in this integration. */
  bike: null,

  /** The search example of the "Find a stop" answers: a network landmark. */
  examples: { search: 'Civic Center' },
};
