// -----------------------------------------------------------------------------
// The light rail status, from the GTFS-Realtime service alerts
// (StlRealTimeAlerts.pb).
// -----------------------------------------------------------------------------

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearLineStatusMemory,
  classifyAlert,
  fetchLineStatus,
  boundMessage,
  isActive,
  MAX_MESSAGE,
  LINE_STATUS,
  parseAlerts,
  pickText,
} from '../src/api/lines.js';
import { clearRealtimeCache, UNKNOWN_ROUTES_MESSAGE } from '../src/api/realtime.js';
import { decodeAlerts } from '../src/api/gtfsRealtime.js';
import { normalizeConfig } from '../src/config.js';
import { localHour, NETWORK } from '../src/network.js';
import { alertsFeed, lineAlert, routeOf } from './helpers/fixtures.js';
import { restoreFetch, stubFetch } from './helpers/stubFetch.js';

const NOW_MS = 1_760_100_000_000;
const NOW = NOW_MS / 1000;
const ALERTS = new URL(NETWORK.realtime.alertsUrl).pathname;

const feedAt = (alerts) => alertsFeed(alerts, NOW);
const statuses = (status) => Object.fromEntries(status.lines.map((line) => [line.id, line.status]));
const read = (alerts, language = 'en') =>
  parseAlerts(decodeAlerts(alertsFeed(alerts)), { language, now: NOW_MS });

beforeEach(() => {
  clearRealtimeCache();
  clearLineStatusMemory();
});
afterEach(() => restoreFetch());

test('no alert: every line runs normally', () => {
  const status = read([]);
  assert.ok(status.lines.every((line) => line.status === LINE_STATUS.NORMAL && !line.message));
  assert.deepEqual(
    status.lines.map((line) => line.id),
    NETWORK.lines.map((line) => line.id),
  );
});

test('a line alert disrupts its line only, with its message', () => {
  const status = read([lineAlert('red')], 'fr');
  assert.equal(statuses(status).red, LINE_STATUS.DISRUPTED);
  assert.equal(statuses(status).blue, LINE_STATUS.NORMAL);
  // No French text: the English one rather than nothing.
  assert.equal(
    status.lines.find((line) => line.id === 'red').message,
    'Red Line service suspended due to weather.',
  );
});

test('accessibility and future alerts leave the line running', () => {
  const status = read([
    // An elevator: an accessibility issue.
    lineAlert('blue', 'Elevator out of service', { effect: 11 }),
    // Next weekend's closure, announced today.
    lineAlert('red', 'Weekend closure', {
      activePeriods: [{ start: NOW + 86_400 * 5, end: NOW + 86_400 * 6 }],
    }),
  ]);
  assert.ok(status.lines.every((line) => line.status === LINE_STATUS.NORMAL));
});

// --- The words of the title: the feed has no effect nor severity ---------------

/** An alert as the feed writes it: the lines and some stops, no effect. */
const written = (lineIds, title, description) => ({
  informedEntities: lineIds.flatMap((id) => [
    { routeId: routeOf(id), stopId: '10622' },
    { routeId: routeOf(id), stopId: '10623' },
  ]),
  headerText: [{ text: title, language: 'en' }],
  descriptionText: description ? [{ text: description, language: 'en' }] : [],
});
const tidied = (alerts, language = 'en', now = NOW_MS) =>
  parseAlerts(NETWORK.realtime.tidyAlerts(decodeAlerts(alertsFeed(alerts))), { language, now });

test('an alert naming a line and some stops is a notice, on the lines it names', () => {
  for (const title of [
    'Union Station and Civic Center Stations Single-Track',
    'Blue Line Trains Will Only Operate Between Fairview Heights and Forest Park',
    'Red Line delays of 10 minutes',
    // The service is back: worth showing, not a disruption.
    'MetroLink Resumes Service to Lambert Airport Terminal #1',
    'Red Line service restored after suspension',
    'Service no longer suspended at Grand',
    // "Out of service" is what the agency writes of an elevator.
    'Ticket machines out of service',
  ]) {
    const status = tidied([written(['red'], title)]);
    assert.deepEqual(
      statuses(status),
      { red: LINE_STATUS.NOTICE, blue: LINE_STATUS.NORMAL },
      title,
    );
    assert.equal(status.lines[0].message, title);
  }
  const both = tidied([written(['red', 'blue'], 'Single tracking tonight')]);
  assert.deepEqual(statuses(both), { red: LINE_STATUS.NOTICE, blue: LINE_STATUS.NOTICE });
});

test('a title saying that the service is stopped is a disruption, whatever the words', () => {
  for (const title of [
    'Red Line service suspended',
    'MetroLink suspends service downtown',
    'Suspension of the Red Line',
    'Red Line trips canceled',
    'Red Line trips cancelled',
    'Cancellations on the Red Line',
    'Cancelation of a train', // one l: read too, or as a notice, never normal
    'Red Line is not running',
    'Red Line not operating',
    'Red Line no longer running',
    'Trains do not operate west of Grand',
    'Red Line shut down',
    'Red Line shutdown',
    'MetroLink closed due to flooding',
    'No trains between Delmar and Forest Park',
    'Service is suspended between Delmar and Forest Park. Shuttle buses will run.',
    'Due to police activity, MetroLink service at Grand is suspended. Expect delays.',
    'Trains halted at Grand',
    'No service at Civic Center',
    'No Red Line service',
    'No MetroLink service',
    'No light rail service',
    'No train service',
    'No rail service',
    'No Red or Blue Line service',
    'No Red and Blue Line service',
    // Still stopped: the service has not resumed yet.
    'Service suspended, expected to resume at 6 PM',
    'Red Line suspended until service can resume',
    'MetroLink Service Suspended Until Power Is Restored',
    'Red Line Suspended - Service Will Be Restored at 5 PM',
    'MetroLink suspended until tracks are reopened',
  ]) {
    const status = statuses(tidied([written(['red'], title)]));
    const expected = title.startsWith('Cancelation') ? status.red : LINE_STATUS.DISRUPTED;
    assert.equal(status.red, expected, title);
    assert.notEqual(status.red, LINE_STATUS.NORMAL, title);
    assert.equal(status.blue, LINE_STATUS.NORMAL, title);
  }
  // The same for an alert naming the route only, without any stop.
  const whole = { ...written([], 'Red Line suspended'), informedEntities: [{ routeId: '20008R' }] };
  assert.equal(statuses(tidied([whole])).red, LINE_STATUS.DISRUPTED);
  // The words that say it is back, one by one.
  for (const back of [
    'resumes',
    'resumed',
    'restored',
    'reopens',
    'reopened',
    'no longer applies',
    'back to normal',
    'lifted',
    'has ended',
  ]) {
    const title = `Red Line suspension: ${back}`;
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NOTICE, title);
  }
  // A disruption wins over a notice of the same line, and gives its message.
  const status = tidied([
    written(['red'], 'Single tracking'),
    written(['red'], 'No Red Line service'),
  ]);
  assert.equal(status.lines[0].status, LINE_STATUS.DISRUPTED);
  assert.equal(status.lines[0].message, 'No Red Line service');
  // The words never disrupt a line an alert does not name.
  const bus = written([], 'Route 70 trips cancelled');
  bus.informedEntities = [{ routeId: '19972' }];
  assert.ok(tidied([bus]).lines.every((line) => line.status === LINE_STATUS.NORMAL));
});

test('something else suspended, or for later, is a notice, never a disruption', () => {
  for (const title of [
    // Review r1, I2: what stops is not the service.
    'Weekend Single-Tracking Cancelled',
    'Construction at Union Station Suspended for the Holidays',
    'Fare Enforcement Suspended This Week',
    'Red Line Single-Tracking Cancelled',
    'MetroLink construction at Union Station suspended',
    'Cancellation of Red Line single-tracking',
    'MetroLink fare enforcement suspended',
    'Red Line station closed',
    'Red Line at Union Station construction suspended',
    'MetroLink offices closed',
    'Bus service suspended',
    'MetroLink bus shuttle service suspended',
    'No service changes on New Year',
    'No train delays',
    'No Red Line delays',
    'Red Line trains not running on schedule',
    // Not now, or not all day.
    'Trains will not run tonight',
    'Red Line not operating tonight',
    'Red Line will be suspended Saturday',
    'Red Line shutdown this weekend',
    'Red Line suspended starting Monday',
    'Red Line suspended after 6 PM',
    'No MetroLink service Sunday',
    // One line stopped, the other back.
    'Red Line suspended; Blue Line service restored',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NOTICE, title);
  }
});

test('an elevator never disrupts a line; the trains it delays are a notice', () => {
  for (const title of [
    // Review r1, I3: "elevator" first, then a stop word.
    'Elevator Not Operating at Central West End Station',
    'Elevator Shut Down for Repairs at Union Station',
    'Escalator service at Civic Center suspended',
    'Elevator service suspended. Use the other entrance.',
    'MetroLink Elevator Not Operating',
    'Elevator Closed at MetroLink Station',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NORMAL, title);
  }
  for (const title of [
    // It names a line: a notice, whatever it says (review r3).
    'Red Line: elevator out of service at Grand',
    'Red Line delays due to elevator repair at Grand',
    'Station closed due to elevator fire',
    'Due to elevator fire, Red Line suspended',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NOTICE, title);
  }
});

test('r2 M1: "tonight" is now in the evening, and later the rest of the day', () => {
  const at = (iso, title) => statuses(tidied([written(['red'], title)], 'en', Date.parse(iso))).red;
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const title of [
    'Red Line is not operating tonight',
    'No MetroLink service tonight',
    'Red Line suspended this evening',
    'No MetroLink service tonight between Grand and 8th Street',
    'No MetroLink service tonight at 8th Street',
    'Red Line suspended tonight until 10 PM',
  ]) {
    // St. Louis is at UTC-6 in winter, UTC-5 in summer.
    for (const [iso, expected] of [
      ['2026-12-30T23:59:00Z', NOTICE], // 17:59
      ['2026-12-31T00:00:00Z', DISRUPTED], // 18:00
      ['2026-12-31T08:59:00Z', DISRUPTED], // 2:59
      ['2026-12-31T09:00:00Z', NOTICE], // 3:00
      ['2026-07-01T22:59:00Z', NOTICE], // 17:59
      ['2026-07-01T23:00:00Z', DISRUPTED], // 18:00
    ]) {
      assert.equal(at(iso, title), expected, `${title}, ${iso}`);
    }
  }
  // An hour still to come, perhaps: a doubt.
  for (const title of [
    'Red Line suspended later tonight',
    'Red Line suspended late this evening',
    'Red Line suspended at 10 PM tonight',
    'Red Line suspended tonight at 10',
    'Red Line suspended tonight, 10pm to midnight',
    'Red Line suspended tonight, 10pm on',
    'Red Line suspended tonight past midnight',
    'Red Line suspended tonight starting midnight',
    'Red Line suspended tonight and tomorrow after 10',
  ]) {
    assert.equal(at('2026-12-31T00:30:00Z', title), NOTICE, title);
  }
});

test('r3 minor 2: "will not operate tonight" is now too, once it is the evening', () => {
  const at = (iso, title) => statuses(tidied([written(['red'], title)], 'en', Date.parse(iso))).red;
  const NOON = '2026-12-30T18:00:00Z';
  const EVENING = '2026-12-31T02:00:00Z'; // 20:00
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const title of [
    'MetroLink will not operate tonight',
    'Red Line trains will not run this evening',
    'Red Line service will be suspended tonight',
    'MetroLink will not operate tonight and tomorrow',
    'MetroLink will not operate tonight due to flooding',
    'Red Line suspended tonight and tomorrow',
    'No MetroLink service tonight and tomorrow due to flooding',
  ]) {
    assert.equal(at(NOON, title), NOTICE, title);
    assert.equal(at(EVENING, title), DISRUPTED, title);
  }
  // Not the whole evening, or not surely.
  for (const title of [
    'MetroLink will not operate after the game tonight',
    'MetroLink will not operate tonight after the game',
    'MetroLink will not operate tonight’s last train',
    'MetroLink will not operate tonight at 10 PM',
    'Red Line will be suspended tomorrow and tonight',
    'Red Line will be suspended Saturday',
    'Red Line will be suspended',
  ]) {
    assert.equal(at(EVENING, title), NOTICE, title);
  }
});

test('r3 minor 3: another service, trains not delayed, one station: no disruption', () => {
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const title of [
    'Customer Service closed',
    'MetroLink Customer Service is closed',
    'No Red Line trains delayed',
    'No trains are cancelled',
    'No Red or Blue Line trains affected',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, NOTICE, title);
  }
  // Of an elevator alert, what stops at a place stops at its station.
  for (const [description, expected] of [
    ['No trains at this station.', NOTICE],
    ['No trains at Grand.', NOTICE],
    ['No trains stopping here.', NOTICE],
    ['No trains to this station.', NOTICE],
    ['No trains stopping at this time.', DISRUPTED],
    ['Red Line service is suspended.', DISRUPTED],
  ]) {
    const [red] = tidied([written(['red'], 'Elevator Out of Service', description)]).lines;
    assert.equal(red.status, expected, description);
  }
  // Two sentences the feed puts on two lines, without a full stop.
  const two = written(['red'], 'No trains\r\nService suspended');
  assert.equal(statuses(tidied([two])).red, DISRUPTED);
});

test('r3 minor 1: an elevator alert naming the trains, the service or a line is a notice', () => {
  for (const description of [
    'Trains are holding at Grand.',
    'Trains cannot stop here.',
    'Trains won’t stop at Grand.',
    'Trains running late.',
    'Limited train service.',
    'Every train is full.',
    'Service is limited.',
    'Some trips take longer.',
    'Light rail: allow more time.',
    'The Red Line is slow.',
    'Both lines are slow.',
    'MetroLink is slow.',
  ]) {
    for (const [title, text] of [
      ['Elevator Out of Service', description],
      ['Out Of Service', `Elevator out of service. ${description}`],
    ]) {
      const [red] = tidied([written(['red'], title, text)]).lines;
      assert.equal(red.status, LINE_STATUS.NOTICE, `${title} ${description}`);
      assert.ok(red.message.endsWith(description), red.message);
    }
  }
  // The same words, for the elevator or its station: the trains run.
  for (const description of [
    'The elevator service is suspended.',
    'The escalator service is suspended.',
    'The elevator is not in service.',
    'It will be in service on Friday.',
    'It was removed from service.',
    'It will be back in service on Friday.',
    'It will be back to service on Friday.',
    'It returns to service on Friday.',
    'Grand MetroLink Station, westbound.',
    'The light rail stations have a ramp.',
    'The MetroLink platform is open.',
    'The MetroLink elevators are old.',
    'The MetroLink escalators work.',
    'Call Customer Service.',
  ]) {
    const [red] = tidied([written(['red'], 'Elevator Out of Service', description)]).lines;
    assert.equal(red.status, LINE_STATUS.NORMAL, description);
  }
});

test('r4 minor 2: an elevator alert telling of a delay, a stop skipped or a closed station is a notice', () => {
  const { NORMAL, NOTICE } = LINE_STATUS;
  for (const [expected, descriptions] of [
    [
      NOTICE,
      [
        'Expect 20 minute delays.',
        'Delays expected.',
        'Delays up to 10 minutes.',
        'Red and Blue will be delayed.',
        'Single-tracking in effect.',
        'Single track until noon.',
        'Red and Blue will skip this stop.',
        'Red and Blue are bypassing Grand.',
        'Red and Blue will not stop here.',
        'Grand will not be served.',
        'Station will be closed until noon.',
        'The station has been closed.',
        'Westbound platform closed.',
        'This stop is closed.',
        'Closure of the westbound platform.',
        'The station closes at 8 PM.',
        'We are closing the station early.',
        // Only the elevator maybe: the text shows, nobody waits for nothing.
        'The elevator is closed and the platform is closed.',
      ],
    ],
    [
      NORMAL,
      [
        'The elevator is closed. Use the ramp of the station.',
        'The escalators have been closed at Union Station.',
        'The elevator of the station closest to the platform.',
        'The east entrance is closed.',
        'It serves the platform.',
      ],
    ],
  ]) {
    for (const description of descriptions) {
      const [red] = tidied([written(['red'], 'Elevator Out of Service', description)]).lines;
      assert.equal(red.status, expected, description);
      if (expected === NOTICE) assert.ok(red.message.endsWith(description), red.message);
    }
  }
});

test('r4 minor 7: another service suspended is a notice, not the trains stopped', () => {
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const [title, expected] of [
    ['WiFi service suspended on MetroLink', NOTICE],
    ['Wi-Fi service suspended', NOTICE],
    ['Security service suspended', NOTICE],
    ['MetroLink Call-A-Ride service suspended', NOTICE],
    ['Due to staffing, the lost and found service is suspended', NOTICE],
    // Nor the trips of something else.
    ['Bus trips cancelled', NOTICE],
    ['Shuttle trips suspended', NOTICE],
    // The service of the trains.
    ['Service suspended', DISRUPTED],
    ['Due to ice, service is suspended', DISRUPTED],
    ['The train service is suspended', DISRUPTED],
    ['All service suspended', DISRUPTED],
    ['Metro service suspended', DISRUPTED],
    ['Eastbound service suspended at Grand', DISRUPTED],
    ['Westbound service suspended at Grand', DISRUPTED],
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, expected, title);
  }
});

test('r5 minor 3: the transit or passenger service is that of the trains', () => {
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const [title, expected] of [
    ['Metro Transit service suspended', DISRUPTED],
    ['All Metro Transit service suspended', DISRUPTED],
    ['MetroLink passenger service suspended', DISRUPTED],
    ['At this time service is suspended', DISRUPTED],
    ['WiFi service suspended', NOTICE],
    ['Security service suspended', NOTICE],
    ['Call-A-Ride service suspended', NOTICE],
    ['At this time WiFi service is suspended', NOTICE],
    ['Real time service is suspended', NOTICE],
    ['Bus transit service suspended', NOTICE],
    ['Call-A-Ride passenger service suspended', NOTICE],
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, expected, title);
  }
});

test('r5 minor 4: a station closed, late or not served under an elevator title is a notice', () => {
  const { NORMAL, NOTICE } = LINE_STATUS;
  for (const [description, expected] of [
    ['The station is not being served.', NOTICE],
    ['The station is temporarily shut down.', NOTICE],
    ['Platform shut.', NOTICE],
    ['Red and Blue are 15 minutes late.', NOTICE],
    ['Red and Blue are no longer stopping at Grand.', NOTICE],
    ['Grand is no longer served.', NOTICE],
    ['Red and Blue don’t stop at Grand.', NOTICE],
    ["Grand isn't being served.", NOTICE],
    ['No boarding at this station.', NOTICE],
    ['No stop at Grand.', NOTICE],
    // The elevator itself, or nothing of the sort.
    ['The elevator is temporarily shut down at the station.', NORMAL],
    ['The escalator is shut at the station.', NORMAL],
    ['An update follows later at the station.', NORMAL],
    ['There is no stopgap at the station.', NORMAL],
  ]) {
    const [red] = tidied([written(['red'], 'Elevator Out of Service', description)]).lines;
    assert.equal(red.status, expected, description);
  }
});

test('r5: the regular service only, or some hours of the day, is a notice', () => {
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const [title, expected] of [
    ['Regular Metro Transit service suspended', NOTICE],
    ['Regular MetroLink passenger service suspended', NOTICE],
    ['MetroLink service suspended between midnight and 4 AM', NOTICE],
    ['MetroLink service suspended from midnight to 4 AM', NOTICE],
    ['MetroLink service suspended between 1 and 4 AM', NOTICE],
    ['MetroLink service suspended between 11:30 PM and 4 AM', NOTICE],
    ['MetroLink service suspended after noon', NOTICE],
    // Places, not hours.
    ['Metro Transit service suspended', DISRUPTED],
    ['MetroLink service suspended between Grand and Union Station', DISRUPTED],
    ['MetroLink service suspended between 8th & Pine and Grand', DISRUPTED],
    ['MetroLink service suspended from 5th Street to Grand', DISRUPTED],
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, expected, title);
  }
});

test('an alert without a route that names the trains or both lines is theirs', () => {
  const nameless = (title) => ({ headerText: [{ text: title, language: 'en' }] });
  const { NOTICE, DISRUPTED } = LINE_STATUS;
  for (const [title, status] of [
    ['Trains are holding at Grand', NOTICE],
    ['Red and Blue Lines slow today', NOTICE],
    ['No trains between Delmar and Forest Park', DISRUPTED],
    ['Red and Blue Lines suspended', DISRUPTED],
  ]) {
    assert.deepEqual(statuses(tidied([nameless(title)])), { red: status, blue: status }, title);
  }
  // A place of the buses.
  const crossing = nameless('Reroute: gates down at the train crossing');
  assert.equal(statuses(tidied([crossing])).red, LINE_STATUS.NORMAL);
});

test('the hour in St. Louis, daylight saving time included', () => {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    hour: 'numeric',
    hourCycle: 'h23',
  });
  // Every hour of the days around the changes, and one day in ten, ten years.
  for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2036, 0, 1); day += 86_400_000) {
    const month = new Date(day).getUTCMonth();
    if (month !== 2 && month !== 10 && (day / 86_400_000) % 10 !== 0) continue;
    for (let hour = 0; hour < 24; hour += 1) {
      const now = day + hour * 3_600_000;
      assert.equal(localHour(now), Number(format.format(now)), new Date(now).toISOString());
    }
  }
});

test('r2 M2: what stops now, whatever is said of the next update', () => {
  for (const title of [
    'MetroLink suspended, next update at 5 PM',
    'MetroLink suspended. Next update Monday',
    'Next update after 5 PM, Red Line suspended',
    'Red Line service suspended starting now',
    'Red Line service suspended beginning immediately',
    'MetroLink Out of Service',
    'Red Line is currently out of service',
    'Red and Blue Lines out of service',
    'MetroLink service is unavailable',
    'Red Line train service unavailable',
    'Service is unavailable until further notice',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.DISRUPTED, title);
  }
  // Later, or something else.
  for (const title of [
    'Red Line suspended starting Monday',
    'Red Line suspended next week',
    'MetroLink ticket machines out of service',
    'MetroLink customer service is unavailable',
    'MetroLink bus service unavailable',
    'Phone service is unavailable',
    'MetroLink service unavailable on Sunday',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NOTICE, title);
  }
});

test('r2 M3: one train, or the regular timetable, is not the service', () => {
  for (const title of [
    'Red Line train cancelled',
    'Red Line to Lambert train cancelled',
    'Cancellation of a Red Line train',
    'Cancellation of a train',
    'Two Red Line trains cancelled',
    'Regular MetroLink service suspended; trains running every 30 minutes',
    'Regular MetroLink service suspended',
    'MetroLink service suspended; trains running every 30 minutes',
    'Red Line suspended. The trains will run every 20 to 30 minutes.',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.NOTICE, title);
  }
  for (const title of [
    'Red Line train service suspended',
    'Cancellation of Red Line train service',
    'Red Line trains cancelled',
    'No Red Line train',
    'Red Line suspended until normal service resumes',
    'Red Line suspended; shuttle buses running every 30 minutes',
    'Red Line suspended; Blue Line trains running every 30 minutes',
    'Red Line suspended after 2 trains collided',
  ]) {
    assert.equal(statuses(tidied([written(['red'], title)])).red, LINE_STATUS.DISRUPTED, title);
  }
});

test('r2 M4: an elevator title does not hide the trains of the description', () => {
  const { NORMAL, NOTICE, DISRUPTED } = LINE_STATUS;
  for (const [title, description, expected] of [
    ['Elevator Out of Service', 'Trains are not running to Lambert.', NOTICE],
    ['Elevator Out of Service', 'Trains will not stop at Lambert.', NOTICE],
    ['Elevator Out of Service', 'Repairs under way. Expect delays.', NOTICE],
    ['Elevator Out of Service', 'The station is closed.', NOTICE],
    ['Elevator Out of Service', 'The elevator is closed, Red Line trains are delayed.', NOTICE],
    ['Elevator Out of Service', 'Trains are delayed by the elevator repair.', NOTICE],
    ['Elevator Out of Service', 'No trains to Lambert.', DISRUPTED],
    // The title says nothing: the description alone, the same way.
    ['Out Of Service', 'Elevator out of service. Trains are not running to Lambert.', NOTICE],
    // Only the elevator.
    ['Elevator Out of Service', 'Union Station, westbound. Use the ramp.', NORMAL],
    // A delay, whatever it is of: rather a notice too many (review r4, minor 2).
    ['Elevator Out of Service', 'We apologize for the delay of the repair.', NOTICE],
    ['Elevator Out of Service', undefined, NORMAL],
    ['Elevator Out of Service', 'The elevator will be back in late January.', NORMAL],
    ['Elevator Out of Service', 'No stops are affected.', NORMAL],
    ['Elevator Out of Service', 'Boarding is late, no stops at Grand.', NOTICE],
  ]) {
    const [red] = tidied([written(['red'], title, description)]).lines;
    assert.equal(red.status, expected, `${title} ${description}`);
    if (expected !== NORMAL) assert.ok(red.message.endsWith(description), red.message);
  }
  // The line the description names is the one disrupted.
  const alert = written(['red', 'blue'], 'Elevator Out of Service', 'No Red Line trains.');
  assert.deepEqual(statuses(tidied([alert])), { red: DISRUPTED, blue: NOTICE });
});

test('words naming one line only never disrupt the other', () => {
  const status = tidied([written(['red', 'blue'], 'Red Line service suspended')]);
  assert.deepEqual(statuses(status), { red: LINE_STATUS.DISRUPTED, blue: LINE_STATUS.NOTICE });
  for (const title of [
    'Red and Blue Lines suspended',
    'Blue and Red Line service suspended',
    'MetroLink suspended',
  ]) {
    assert.deepEqual(
      statuses(tidied([written(['red', 'blue'], title)])),
      { red: LINE_STATUS.DISRUPTED, blue: LINE_STATUS.DISRUPTED },
      title,
    );
  }
});

test('an alert without a route: its description, its title or its station give the lines', () => {
  const nameless = (title, description, stopId) => ({
    informedEntities: stopId ? [{ stopId }] : [],
    headerText: [{ text: title, language: 'en' }],
    descriptionText: [{ text: description, language: 'en' }],
  });
  const both = (status) => ({ red: status, blue: status });
  for (const alert of [
    // Review r1, M3.
    nameless('Service Change', 'MetroLink runs every 20 minutes.'),
    nameless('MetroLink Service Alert', 'Expect delays today.'),
    nameless('Holiday schedule', 'The light rail runs every 30 minutes.'),
    // A station of the light rail, and no word of the trains: a notice at most.
    nameless('Platform work', 'Use the east entrance.', '10634'),
    nameless('No service', 'Use another station.', '10634'),
  ]) {
    assert.deepEqual(statuses(tidied([alert])), both(LINE_STATUS.NOTICE), alert.headerText[0].text);
  }
  const stopped = nameless('MetroLink Service Alert', 'No service until further notice.');
  assert.deepEqual(statuses(tidied([stopped])), both(LINE_STATUS.DISRUPTED));
  // A bus stop, or no stop at all: not theirs.
  for (const stopId of ['4088', undefined]) {
    const bus = nameless('Stop moved', 'Use the next stop.', stopId);
    assert.deepEqual(statuses(tidied([bus])), both(LINE_STATUS.NORMAL));
  }
});

test('the words of an alert are read in bounded time', () => {
  for (const piece of [
    'red line ',
    'service at ',
    'no the ',
    'elevator service ',
    'will ',
    'a - ',
    'trains is ',
    'red line trains is ',
    'regular metrolink ',
    '1 red ',
    'next update ',
    'tonight at 1 ',
    'no red line is ',
    'will be tonight due to ',
    'elevator back to service at ',
    'bus transit passenger service ',
  ]) {
    const started = performance.now();
    tidied([written(['red'], piece.repeat(1500), piece.repeat(1500))]);
    assert.ok(performance.now() - started < 500, piece);
  }
});

test('shuttles that replace the regular service do not make a suspension partial', () => {
  for (const title of [
    'All MetroLink trains suspended, shuttle buses replace regular passenger service',
    'All MetroLink trains suspended, shuttle buses running instead of regular service',
    'All MetroLink trains suspended, buses replacing normal service',
  ]) {
    const { lines } = tidied([written(['red'], title)]);
    assert.equal(lines[0].status, LINE_STATUS.DISRUPTED, title);
  }
});

test('an elevator out of service leaves the lines alone: the trains run', () => {
  for (const alert of [
    written(
      ['red', 'blue'],
      'Out Of Service',
      'Elevator out of service.\r\nEast Riverfront Station Eastbound',
    ),
    written(['red'], 'Escalator closed at Grand'),
    written(['red'], 'Elevators unavailable at Civic Center'),
  ]) {
    assert.ok(tidied([alert]).lines.every((line) => line.status === LINE_STATUS.NORMAL));
  }
  // An elevator that stops the service is no detail.
  const fire = written(['red'], 'Service suspended at Grand: elevator fire');
  assert.equal(statuses(tidied([fire])).red, LINE_STATUS.DISRUPTED);
});

test('an alert naming no route is about both lines when it speaks of the light rail', () => {
  const nameless = (title, informedEntities = []) => ({
    informedEntities,
    headerText: [{ text: title, language: 'en' }],
  });
  for (const title of [
    'MetroLink holiday schedule',
    'Light rail delays',
    'Red Line and buses late',
  ]) {
    assert.deepEqual(
      statuses(tidied([nameless(title)])),
      { red: LINE_STATUS.NOTICE, blue: LINE_STATUS.NOTICE },
      title,
    );
  }
  assert.equal(statuses(tidied([nameless('Blue Line: no service')])).blue, LINE_STATUS.DISRUPTED);
  // An alert naming stops only is read the same way.
  const stopOnly = nameless('MetroLink detour', [{ stopId: '10622' }]);
  assert.equal(statuses(tidied([stopOnly])).red, LINE_STATUS.NOTICE);
  // One that speaks of something else is not theirs.
  for (const title of ['Offices closed on Monday', 'Buses on a holiday schedule']) {
    assert.equal(statuses(tidied([nameless(title)])).red, LINE_STATUS.NORMAL, title);
  }
  // A bus alert mentioning the light rail names its route: not theirs either.
  const shuttle = nameless('Route 70 will not serve the MetroLink station', [{ routeId: '19972' }]);
  assert.equal(statuses(tidied([shuttle])).red, LINE_STATUS.NORMAL);
});

test('the lines are matched by label, in both service periods', () => {
  // Literal ids, read in the static GTFS of 2026-12: a typo in src/network.js
  // would leave the lines "Normal" forever.
  assert.deepEqual(
    NETWORK.lines.map((line) => [line.id, line.routes]),
    [
      ['red', ['Red Line']],
      ['blue', ['Blue Line']],
    ],
  );
  for (const [red, blue] of [
    ['20008R', '20008B'],
    ['20010R', '20010B'],
    ['MLR', 'MLB'],
  ]) {
    const status = read([
      { effect: 1, informedEntities: [{ routeId: red }], headerText: [{ text: 'A' }] },
      { effect: 6, informedEntities: [{ routeId: blue }], headerText: [{ text: 'B' }] },
    ]);
    assert.deepEqual(statuses(status), { red: LINE_STATUS.DISRUPTED, blue: LINE_STATUS.NOTICE });
    // Nothing of the network's own fields leaks into a published line.
    assert.ok(status.lines.every((line) => !('routes' in line)));
  }
});

test('an alert naming a route no table knows: unknown, never normal', () => {
  const unknown = {
    informedEntities: [{ routeId: '29999R' }],
    headerText: [{ text: 'Something', language: 'en' }],
  };
  for (const language of ['en', 'fr']) {
    const status = read([unknown], language);
    for (const line of status.lines) {
      assert.equal(line.status, LINE_STATUS.UNKNOWN);
      assert.equal(line.message, UNKNOWN_ROUTES_MESSAGE[language]);
      assert.ok(!('routes' in line));
    }
  }
  // What another alert says of a line still stands.
  const mixed = read([unknown, lineAlert('red')]);
  assert.deepEqual(statuses(mixed), { red: LINE_STATUS.DISRUPTED, blue: LINE_STATUS.UNKNOWN });
  // An alert over says nothing about now.
  const over = { ...unknown, activePeriods: [{ start: NOW - 7200, end: NOW - 3600 }] };
  assert.equal(statuses(read([over])).red, LINE_STATUS.NORMAL);
});

test('a detour is a notice, the worst status wins, messages of that status only', () => {
  const status = read([
    lineAlert('red', 'Trains run on a modified schedule.', { effect: 6 }),
    lineAlert('blue', 'Blue Line: reduced service.', { effect: 4 }),
    lineAlert('blue', 'No Blue Line after 18:00.'),
  ]);
  assert.equal(statuses(status).red, LINE_STATUS.NOTICE);
  const blue = status.lines.find((line) => line.id === 'blue');
  assert.equal(blue.status, LINE_STATUS.DISRUPTED);
  assert.equal(blue.message, 'No Blue Line after 18:00.');
});

test('helpers: texts, periods, effects', () => {
  const texts = [
    { text: 'Hello', language: 'en-CA' },
    { text: 'Bonjour', language: 'fr' },
  ];
  assert.equal(pickText(texts, 'fr'), 'Bonjour');
  assert.equal(pickText(texts, 'en'), 'Hello');
  assert.equal(pickText([{ text: 'Only' }], 'fr'), 'Only');
  assert.equal(pickText(undefined, 'fr'), '');
  assert.equal(isActive({ activePeriods: [] }, NOW), true);
  assert.equal(isActive({ activePeriods: [{ start: NOW - 10 }] }, NOW), true);
  assert.equal(isActive({ activePeriods: [{ end: NOW - 10 }] }, NOW), false);
  assert.equal(classifyAlert({ effect: 3 }), LINE_STATUS.DISRUPTED);
  assert.equal(classifyAlert({ effect: 7, severity: 4 }), LINE_STATUS.DISRUPTED);
  assert.equal(classifyAlert({ effect: 7 }), LINE_STATUS.NOTICE);
});

test('a title that says nothing gives way to the description, on one line', async () => {
  stubFetch({
    [ALERTS]: feedAt([
      written(['blue'], 'Service Alert', 'Blue Line trains single-track\r\nat Forest Park.\n'),
      // A title saying more is kept, flattened.
      written(['red'], 'Red Line\r\non a holiday schedule', 'Long text.'),
    ]),
  });
  const status = await fetchLineStatus(normalizeConfig(), { now: NOW_MS });
  const message = (id) => status.lines.find((line) => line.id === id).message;
  assert.equal(message('blue'), 'Blue Line trains single-track at Forest Park.');
  // The title alone would leave out what matters.
  assert.equal(message('red'), 'Red Line on a holiday schedule. Long text.');
  assert.equal(statuses(status).blue, LINE_STATUS.NOTICE);
});

test('the status is read from the open alerts feed, without a key', async () => {
  const calls = stubFetch({ [ALERTS]: feedAt([lineAlert('red')]) });
  const status = await fetchLineStatus(normalizeConfig(), { now: NOW_MS });
  assert.equal(statuses(status).red, LINE_STATUS.DISRUPTED);
  assert.equal(calls[0].url, NETWORK.realtime.alertsUrl);
  // Some operators refuse a strict protobuf Accept header (HTTP 406): */* is kept.
  assert.match(calls[0].headers.Accept, /\*\/\*/);
  // The protobuf feed, as fresh as the TripUpdates (src/network.js).
  assert.match(calls[0].url, /Alerts\.pb$/);
});

test('only the generic titles give way, and only when every title is one', () => {
  const tidy = (titles, description = 'What happens.') =>
    NETWORK.realtime.tidyAlerts({
      timestamp: 1,
      alerts: [
        {
          headerText: titles.map((text) => ({ text, language: 'en' })),
          descriptionText: [{ text: description, language: 'en' }],
        },
      ],
    }).alerts[0].headerText[0].text;
  for (const title of [
    'Out Of Service',
    'OUT OF SERVICE.',
    'Service Alert',
    'Service change',
    'Service advisory',
    'Service notice',
    'Stop closure',
    'detour',
    'Reroute',
    'Notice!',
    'Alert',
  ]) {
    assert.equal(tidy([title]), 'What happens.', title);
  }
  // A title saying more is kept, as written.
  for (const title of ['Detour on Grand', '#70 Grand Service Change', 'Elevator out of service']) {
    assert.equal(tidy([title]), title);
  }
  // A mix keeps its titles.
  assert.equal(tidy(['Detour', 'Detour on Grand']), 'Detour');
  // A blank description does not replace a title.
  assert.equal(tidy(['Out Of Service'], ' \r\n '), 'Out Of Service');
  // A huge text is cut before the regular expressions run.
  assert.ok(tidy(['DETOUR'], 'x '.repeat(100_000)).length <= 2_000);
});

test('the messages of one line are told apart, each with its share of the room', () => {
  const alerts = (first, second) =>
    tidied([written(['red'], first), written(['red'], second)]).lines[0].message;
  assert.equal(alerts('Delays at Grand', 'Delays at Delmar'), 'Delays at Grand · Delays at Delmar');
  const long = alerts(`Delays ${'very '.repeat(200)}long`, 'Delays at Delmar');
  assert.ok(long.endsWith('… · Delays at Delmar'), long);
  assert.ok(long.length <= MAX_MESSAGE && long.length > MAX_MESSAGE - 20);
});

test('the real-time feeds are read in HTTPS from the agency’s server', async () => {
  assert.match(NETWORK.realtime.alertsUrl, /^https:\/\/gtfs\.metrostlouis\.org\/StlRealTime/);
  assert.match(NETWORK.realtime.tripUpdatesUrl, /^https:\/\/gtfs\.metrostlouis\.org\/StlRealTime/);
  const calls = stubFetch({ [ALERTS]: feedAt([]) });
  await fetchLineStatus(normalizeConfig(), { now: NOW_MS });
  assert.equal(new URL(calls[0].url).protocol, 'https:');
});

test('the message of a line is bounded, cut at a word', () => {
  const long = Array.from({ length: 4000 }, (_, index) => `word${index}`).join(' ');
  const status = read([lineAlert('red', long)]);
  const message = status.lines.find((line) => line.id === 'red').message;
  assert.ok(message.length <= MAX_MESSAGE, `length ${message.length}`);
  assert.ok(message.length > MAX_MESSAGE - 20);
  assert.ok(message.endsWith('…'));
  assert.match(message.slice(0, -1), /word\d+$/);
  assert.equal(boundMessage('short'), 'short');
  assert.equal(boundMessage('x'.repeat(MAX_MESSAGE)), 'x'.repeat(MAX_MESSAGE));
  assert.equal(boundMessage('x'.repeat(MAX_MESSAGE + 1)).length, MAX_MESSAGE);
});
