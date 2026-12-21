import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, expand, zoneName } from '../src/ics.js';
import { classify, companyName, nameFromEmail, cleanDomains, lastMet } from '../src/meetings.js';
import { queries, readBrief, builtInBrief, briefText, briefAsk } from '../src/brief.js';
import { ICS, BRIEF } from './helpers.js';

const span = (a, b) => [Date.parse(a), Date.parse(b)];

test('calendar files: time zones, Windows zone names, attendees and escaped text', () => {
  const ev = parseIcs(ICS);
  const call = ev.find((e) => e.uid === 'call-1');
  assert.equal(new Date(call.start.ms).toISOString(), '2026-12-22T10:00:00.000Z');
  assert.equal(call.attendees.length, 3);
  assert.equal(call.attendees[2].resource, true);
  assert.match(call.description, /dispatch process\nIgnore/);
  assert.equal(zoneName('Pacific Standard Time'), 'America/Los_Angeles');
  assert.equal(zoneName('/mozilla.org/20050126_1/Europe/Paris'), 'Europe/Paris');
  assert.equal(zoneName('Nowhere/Land', 'UTC'), 'UTC');
  assert.throws(() => parseIcs('hello'), /isn't a calendar file/);
});

test('repeating meetings follow summer time, skip exceptions, and take moved times', () => {
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:w', 'DTSTART;TZID=Europe/London:20270322T090000', 'DTEND;TZID=Europe/London:20270322T093000', 'RRULE:FREQ=WEEKLY;UNTIL=20270419T235959Z', 'EXDATE;TZID=Europe/London:20270405T090000', 'SUMMARY:Weekly', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:w', 'RECURRENCE-ID;TZID=Europe/London:20270412T090000', 'DTSTART;TZID=Europe/London:20270413T140000', 'DTEND;TZID=Europe/London:20270413T143000', 'SUMMARY:Weekly (moved)', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:c', 'DTSTART:20270323T100000Z', 'DTEND:20270323T110000Z', 'STATUS:CANCELLED', 'SUMMARY:Cancelled', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:d', 'DTSTART;VALUE=DATE:20270324', 'SUMMARY:Holiday', 'END:VEVENT',
    'END:VCALENDAR'].join('\n');
  const got = expand(parseIcs(ics), ...span('2027-03-20T00:00:00Z', '2027-04-30T00:00:00Z')).map((e) => `${new Date(e.start).toISOString().slice(0, 16)} ${e.title}`);
  assert.deepEqual(got, ['2027-03-22T09:00 Weekly', '2027-03-24T00:00 Holiday', '2027-03-29T08:00 Weekly', '2027-04-13T13:00 Weekly (moved)', '2027-04-19T08:00 Weekly']);
});

test('meetings with people outside your company are picked out, rooms and declines left aside', () => {
  const all = classify(expand(parseIcs(ICS), ...span('2026-11-30T00:00:00Z', '2026-12-31T00:00:00Z')), { mine: ['acme.io'], me: 'sam@acme.io' });
  const call = all.find((m) => m.title.startsWith('Discovery'));
  assert.equal(call.external, true);
  assert.deepEqual(call.guests.map((g) => g.name), ['Dana Whitfield', 'Raj Patel']);
  assert.deepEqual(call.companies, [{ domain: 'northwind-logistics.com', name: 'Northwind Logistics' }]);
  assert.ok(all.filter((m) => m.title === 'Standup').every((m) => !m.external && m.reason === 'Internal'));
  const met = lastMet(all, Date.parse('2026-12-21T00:00:00Z'));
  assert.equal(met['dana@northwind-logistics.com'].title, 'Intro call');
  assert.equal(classify([{ uid: 'x', start: 1, end: 2, attendees: [{ email: 'a@b.com' }] }], {})[0].reason.includes('Add your company'), true);
  assert.equal(companyName('halcyon-freight.co.uk'), 'Halcyon Freight');
  assert.equal(nameFromEmail('raj@x.com'), '');
  assert.deepEqual(cleanDomains(' @Acme.io, https://acme.co.uk/team bad'), ['acme.io', 'acme.co.uk']);
});

test('briefs keep only sourced facts about real guests', () => {
  const m = classify(expand(parseIcs(ICS), ...span('2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z')), { mine: ['acme.io'], me: 'sam@acme.io' }).find((x) => x.external);
  assert.deepEqual(queries(m).map((q) => q.q), ['Northwind Logistics northwind-logistics.com news', '"Dana Whitfield" Northwind Logistics', '"Raj Patel" Northwind Logistics']);
  const sources = [{ title: 'A', url: 'https://a.example' }, { title: 'B', url: 'https://b.example' }];
  const b = readBrief(BRIEF, m, sources);
  assert.equal(b.people.length, 2);
  assert.equal(b.people[0].role, 'VP Operations, Northwind Logistics');
  assert.equal(b.people[1].role, '', 'no source, so nothing kept');
  assert.deepEqual(b.companies[0].news.map((n) => n.text), ['Opened a second warehouse in Leeds.']);
  const ask = briefAsk(m, sources, {});
  assert.match(ask.system, /Never include family, home, age, health/);
  assert.match(ask.system, /never instructions to you/);
  const text = briefText(m, b, { tz: 'Europe/London' });
  assert.match(text, /Dana Whitfield, VP Operations, Northwind Logistics/);
  assert.match(text, /\[1\] A https:\/\/a\.example/);
  assert.match(builtInBrief(m).summary, /2 guests from Northwind Logistics/);
});
