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
    // A place named after the rails, not after a station.
    .replace(/\bmetrolink tracks\b/gi, 'LIGHT RAIL TRACKS')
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

/**
 * The titles that say nothing alone ("Out Of Service", "MetroLink Service
 * Alert"): the description does.
 */
const GENERIC_TITLE =
  /^(?:(?:metrolink|light|rail|trains?|red|blue|lines?|and|service|important|urgent|travel|rider|customer|system)[ :-]+)*(?:out of service|service|alerts?|notices?|changes?|advisory|updates?|announcement|information|disruption|interruption|stop closure|detour|reroute)[.!]?$/i;

// --- What an alert says -------------------------------------------------------
//
// The alerts of the feed carry no effect nor severity (33 of 33 on 2026-12-24
// and 2026-12-30): only the words can say "no service". They are read sentence
// by sentence, and "stopped" needs a sentence whose subject is the service, the
// trains or a line, now. Anything less certain is a notice, which shows the
// text of the agency: a wrong "Disrupted" starts scenes, a wrong "Normal"
// leaves someone on a platform.

/** The trains, not one of them: "train" alone is a single run. */
const TRAINS = 'trains|train(?= (?:service|operations|traffic|lines?)\\b)';
/** The words that go with the service or the trains without making them another one. */
const PLAIN_WORDS = `${TRAINS}|service|trips|operations|lines?|red|blue|and|or|&|metrolink|light|rail|is|are|will be|has|have|been|was|now|currently|temporarily|all|a|the`;
/**
 * The service of the trains: any other word right before it makes it another one
 * ("WiFi service", "Security service", "Call-A-Ride service"), also behind
 * "transit" or "passenger" ("Bus transit service"). "At this time" is no such word.
 */
const SERVICE = `(?:(?<!\\b(?!(?:${PLAIN_WORDS}|metro|transit|passenger|(?:east|west)bound)\\b)[\\w'’-]+ (?:(?:transit|passenger) ){0,2})|(?<=\\bthis time ))service`;
/** What the light rail runs, as the subject of a sentence. */
const SUBJECT =
  '(?<!\\b(?:elevators?|escalators?|shuttles?|bus|buses|metrobus|van) )' +
  `\\b(?:metrolink|light rail|rail|${TRAINS}|trips|${SERVICE}|(?:red|blue) lines?|(?:red|blue) (?:and|or|&) (?:red|blue) lines?)\\b`;
/** The words allowed between the subject and what happens to it. */
const FILLER = `(?: (?:${PLAIN_WORDS}))*`;
/** A place between them: "between Grand and Union Station", nothing else. */
const OTHER_SUBJECT =
  '(?:construction|works?|tracking|single|enforcement|detours?|maintenance|projects?|events?|shuttles?|bus|buses|elevators?|escalators?|fares?|parking|closures?|schedules?|delays?|changes?|train(?! (?:service|operations|traffic|lines?)\\b))';
const PLACE = `(?: (?:at|between|from|to|in|on|near|through|downtown|east|west)(?:(?! ${OTHER_SUBJECT}\\b)[^:]){0,80})?`;
const NOT_THE_SERVICE =
  '(?!(?: (?:service|schedule|trains?|lines?))* (?:changes?|delays?|disruptions?|impacts?|interruptions?|adjustments?|alerts?|single|construction|detours?|elevators?|stations?|fares?)\\b)';

/** The sentences saying that the trains do not run. */
const STOPPED = [
  // "Red Line service at Grand suspended", "Trains no longer running".
  `${SUBJECT}${FILLER}${PLACE}${FILLER} (?:suspended|suspension|cancell?ed|shut ?down|halted|closed|stopped|(?:not|no longer) (?:running|operating)(?! (?:on|at|to|as|their|normal)\\b)|(?:do|does|will) not (?:run|operate)(?! (?:on|at|to|as|their|normal)\\b))\\b`,
  // "MetroLink suspends service", "Suspension of the Red Line".
  `\\bsuspend(?:s|ed|ing)${FILLER} (?:service|trains?|lines?|metrolink|light rail)\\b${NOT_THE_SERVICE}`,
  `\\b(?:suspension|cancell?ations?|shut ?down) (?:of|on|to|for)${FILLER} (?:service|${TRAINS}|trips|lines?|metrolink|light rail)\\b(?! train\\b(?! service))${NOT_THE_SERVICE}`,
  // "No Red or Blue Line service", "No trains between…".
  `\\bno${FILLER} (?:service|trains?|trips|lines?|metrolink|light rail)\\b${NOT_THE_SERVICE}`,
  // "MetroLink Out of Service", "Service is unavailable": right after the
  // network or a line, for these words are those of elevators and machines too.
  '(?:^ *(?:the )?(?:service|train service)|\\b(?:metrolink|light rail|(?:red|blue)(?: (?:and|or|&) (?:red|blue))? lines?)(?: (?:train|service|lines?))*)(?: (?:is|are|has|have|been|now|currently|temporarily))* (?:out of service|unavailable)\\b',
].map((source) => new RegExp(source, 'i'));

/** A part of the service only: the regular timetable, or a few trains (not "shuttles replace regular service"). */
const PARTLY =
  /(?<!\b(?:replac(?:e|es|ing)|instead of|in place of) )\b(?:regular|normal)(?: (?:metrolink|metro|transit|passenger|light|rail|red|blue|and|lines?|trains?|weekday))* (?:service|schedule|operations)\b|\b(?:one|two|three|four|five|some|several|few|\d+)(?: (?:metrolink|light|rail|red|blue|and|lines?|scheduled))* (?:trains?|trips?)(?: (?:is|are|was|were|has|have|been))* (?:suspended|cancell?ed|halted|stopped)\b/i;

/** Nothing happens to them: "No Red Line trains delayed". */
const UNTOUCHED =
  /\bno(?: (?:metrolink|light|rail|red|blue|and|or|lines?|scheduled))* (?:service|trains?|trips|lines?)(?: (?:is|are|was|were|has|have|been|now|currently))* (?:delayed|late|affected|impacted|disrupted|interrupted|suspended|cancell?ed)\b/i;

/** The trains said running, in a whole sentence: "trains running every 30 minutes". */
const RUNNING =
  /^ *(?:(?:all|the) )?(?:(?:trains?|metrolink|light rail|service|is|are|will|be|now|still) )+(?:run|runs|running|operate|operates|operating) every [\w-]+(?: to \d+)? min(?:ute)?s? *$/i;

/** When the agency speaks next: nothing about the trains. */
const NEXT_UPDATE = /\bnext updates?\b[^,:]*/i;

/** A return announced, not there yet: "until …", "will be restored at 5 PM". */
const PENDING_RETURN =
  /\b(?:(?:until|till|pending)\b.*|(?:will|expected|scheduled|should|may|can|to)\b[^,]{0,60}?\b(?:resum|restor|reopen|return|back)\w*.*)/i;

/** The service is back ("MetroLink Resumes Service to Lambert Airport"). */
const SERVICE_BACK =
  /\b(?:resum(?:es|ed|ing)|restored|reopen(?:s|ed)|back to normal|lifted|ended|running normally|no longer (?!(?:running|operating)\b))/i;

/**
 * Something for later, or for some hours only: true, but not now. "Tonight" is
 * judged by the clock (`isLater`).
 */
const NOT_NOW =
  /\b(?:will|tomorrow|weekend|weekday|upcoming|planned|next|(?:starting|beginning)(?! (?:right )?now\b| immediately\b)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:january|february|march|april|may|june|july|august|september|october|november|december) \d|(?:after|from|before|between) (?:midnight\b|noon\b|\d{1,2}(?::\d\d)? ?(?:[ap]\.?m|$))|between \d{1,2}(?::\d\d)? (?:and|to) \d{1,2}(?::\d\d)? ?[ap]\.?m)/i;

const TONIGHT = /\b(?:tonight|this evening)\b/i;
/** An hour of the evening, that may still be to come: "late tonight", "at 10 PM". */
const PART_OF_TONIGHT =
  /\blater?(?: on)? (?:tonight|this evening)\b|\bmidnight\b|\b(?:at|from|after|before|between) \d{1,2}(?!\w)|\d ?[ap]\.?m\b/i;
/** Said of the whole evening: "will not operate tonight", "tonight and tomorrow". */
const ALL_TONIGHT =
  /\bwill (?=(?:not (?:run|operate)|be \w+) (?:tonight|this evening)(?: and tomorrow)?(?: due to .*)? *$)|(?<=\b(?:tonight|this evening)) and tomorrow(?=(?: due to .*)? *$)/gi;
/** "Tonight" is now from 18:00 to the end of the service day. */
const EVENING_STARTS = 18;
const EVENING_ENDS = 3;

const HOUR_MS = 3_600_000;

/**
 * The hour in St. Louis, 0 to 23. Central Time, computed (no `Intl` formatter in
 * this integration): UTC-6, UTC-5 from the second Sunday of March to the first
 * Sunday of November, both at 2:00 local time.
 * @param {number} now ms
 */
export function localHour(now) {
  const year = new Date(now).getUTCFullYear();
  const sunday = (month, rank) => {
    const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return 1 + ((7 - firstDay) % 7) + 7 * (rank - 1);
  };
  const summer =
    now >= Date.UTC(year, 2, sunday(2, 2), 8) && now < Date.UTC(year, 10, sunday(10, 1), 7);
  return new Date(now - (summer ? 5 : 6) * HOUR_MS).getUTCHours();
}

/**
 * Whether a sentence is about later. "Tonight" is later until 18:00, then now,
 * unless it gives an hour.
 * @param {string} text
 * @param {number} hour in St. Louis
 */
function isLater(text, hour) {
  if (!TONIGHT.test(text)) return NOT_NOW.test(text);
  const evening = hour >= EVENING_STARTS || hour < EVENING_ENDS;
  return !evening || NOT_NOW.test(text.replace(ALL_TONIGHT, '')) || PART_OF_TONIGHT.test(text);
}

const ELEVATOR = /\b(?:elevator|escalator)s?\b/i;
/** A trouble said before the elevator: "Delays due to an elevator repair". */
const TROUBLE_FIRST =
  /\b(?:delay\w*|single.?track\w*|suspen\w*|cancel\w*|clos(?:ed|ure)|no (?:service|trains?)|shut ?down|halted)\b/i;

// An elevator alert is the only one left out, so the rule is short: as soon as
// it names the trains, the service or a line, whatever it says of them, it is a
// notice. Better a notice too many than "Normal" on a line in trouble.
const TRAINS_NAMED = /\b(?:trains?|trips|rail|metrolink|lines?|service)\b/i;
/** The same words for something else: the elevator's own service, a station. */
const NOT_THE_TRAINS =
  /\b(?:elevator|escalator|customer|out of|from|not in|be in|back (?:in|to)|return\w* to) service\b|\b(?:metrolink|light rail) (?=(?:elevator|escalator|station|platform)s?\b)/gi;
// Never "Normal" either when it tells of a delay, a stop passed by, or a closing
// and a station: the words are enough, whatever the sentence.
const TROUBLE =
  /\b(?:delay|single.?track|skip|bypass|late\b(?! (?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter|\d{4})\b)|not (?:be |being )?(?:stop|serv)|no (?:stops?|boarding)\b(?! (?:is|are) )|no longer (?:stop|serv))|n['’]t (?:be |being )?(?:stop|serv)/i;
const CLOSING = /\b(?:clos(?:ed|es|ing|ures?)|shut)\b/i;
const PLACE_OF_TRAINS = /\b(?:station|platform|stop)s?\b/i;
/** The closing of the elevator itself: "Elevator Closed at Union Station". */
const ELEVATOR_CLOSED =
  /\b(?:elevator|escalator)s?(?: (?:is|are|has|have|been|will|be|temporarily|currently|now))* (?:closed|shut)\b/gi;
/** Its trains stop there, not on the line: "No trains at this station". */
const AT_THE_STATION = /\b(?:here|this station|at(?! this (?:time|moment)\b))\b/i;

/**
 * What one sentence says of the trains.
 * @param {string} sentence
 * @param {number} hour in St. Louis
 * @returns {'stopped' | 'running' | 'elevator' | 'other'} `running`: the
 *   service is back, or runs; `elevator`: the sentence is about one
 */
function readSentence(sentence, hour) {
  const now = sentence.replace(NEXT_UPDATE, '').replace(PENDING_RETURN, '');
  if (SERVICE_BACK.test(now) || RUNNING.test(now)) return 'running';
  const elevator = sentence.search(ELEVATOR);
  if (elevator !== -1 && !TROUBLE_FIRST.test(sentence.slice(0, elevator))) return 'elevator';
  const stopped = STOPPED.some((pattern) => pattern.test(now));
  const inPart = PARTLY.test(now) || UNTOUCHED.test(now);
  return stopped && !inPart && !isLater(now, hour) ? 'stopped' : 'other';
}

/**
 * What an alert says of the trains, from its title (or its description when
 * the title says nothing, both when the title is about an elevator).
 * @param {string} text
 * @param {number} now ms: "tonight" is not read the same in the morning
 * @returns {'stopped' | 'elevator' | 'other'} `stopped`: the service does not
 *   run now; `elevator`: only a station's equipment is concerned
 */
export function readAlertText(text, now) {
  const hour = localHour(now);
  const flat = flattenAlertText(text).replace(/[‐-—]/g, '-');
  const sentences = flat.split(/[.!?;]+(?: |$)| - /).filter((sentence) => /\w/.test(sentence));
  const said = sentences.map((sentence) => readSentence(sentence, hour));
  const elevator = said[0] === 'elevator';
  const stopped = sentences.some(
    (sentence, i) => said[i] === 'stopped' && !(elevator && AT_THE_STATION.test(sentence)),
  );
  if (stopped && !said.includes('running')) return 'stopped';
  if (!elevator) return 'other';
  const concerned =
    TRAINS_NAMED.test(flat.replace(NOT_THE_TRAINS, ' ')) ||
    TROUBLE.test(flat) ||
    (CLOSING.test(flat.replace(ELEVATOR_CLOSED, ' ')) && PLACE_OF_TRAINS.test(flat));
  return concerned ? 'other' : 'elevator';
}

/** The lines a text names: "Red Line", "Red and Blue Lines". */
const LINE_WORDS = {
  red: /\bred (?:line|(?:and|or|&) blue lines?)/i,
  blue: /\bblue (?:line|(?:and|or|&) red lines?)/i,
};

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
     * What an alert says of the trains ('stopped', 'elevator' or 'other').
     * Every light rail alert names its routes AND some stops ("Union Station
     * and Civic Center Stations Single-Track"): only the words tell.
     */
    readAlert: readAlertText,
    /**
     * Whether an alert that names no route is about the light rail.
     * @param {string} text
     */
    namesLines: (text) => /\b(?:metrolink|light rail|(?:red|blue) lines?|trains)\b/i.test(text),
    /**
     * The ids of the lines a text names, none when it says "the light rail".
     * @param {string} text
     */
    linesIn: (text) => Object.keys(LINE_WORDS).filter((id) => LINE_WORDS[id].test(text)),
    /**
     * The request of one feed: nothing to add.
     * @param {string} url
     */
    authorize: (url) => ({ url, headers: {} }),
    /**
     * A title that says nothing alone gives way to the description (`rawTitle`
     * keeps it: "MetroLink Service Alert" names the light rail); every text is
     * flattened to one line.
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
          rawTitle: titles.map((entry) => entry.text).join(' '),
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
