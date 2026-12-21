import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, fakes, ICS, KEY, OPENAI, BRAVE, TAVILY, RESEND, BASES } from './helpers.js';
import { staticFile } from '../server.mjs';

const NOW = () => Date.parse('2026-12-21T09:00:00Z');
const SETUP = { mine: 'acme.io', me: 'sam@acme.io', timeZone: 'Europe/London', yourCompany: 'Acme' };

test('a calendar file shows the week, picks out the outside meeting, and needs no keys to list it', async () => {
  const s = await start({ now: NOW });
  try {
    await s.api('PUT', '/api/settings', SETUP);
    let r = await s.api('POST', '/api/calendar/file', { text: ICS });
    assert.equal(r.status, 200);
    const call = r.data.meetings.find((m) => m.title.startsWith('Discovery'));
    assert.equal(call.external, true);
    assert.equal(call.status, 'waiting');
    assert.equal(call.brief.by, 'backstory');
    assert.match(call.brief.people[0].background, /Last met at "Intro call"/);
    assert.ok(r.data.meetings.some((m) => m.title === 'Standup' && !m.external));
    assert.equal((await s.api('POST', '/api/calendar/file', { text: 'nope' })).data.error, 'That isn\'t a calendar file.');
    // Writing a brief needs keys, and says so.
    r = await s.api('POST', `/api/meetings/${call.id}/write`);
    assert.match(r.data.error, /search key/);
    // Notes and skipping.
    r = await s.api('PUT', `/api/meetings/${call.id}/notes`, { notes: 'Bring the case study' });
    assert.equal(r.data.meetings.find((m) => m.id === call.id).notes, 'Bring the case study');
    r = await s.api('PUT', `/api/meetings/${call.id}/skip`, { skipped: true });
    assert.equal(r.data.meetings.find((m) => m.id === call.id).skipped, true);
  } finally { await s.close(); }
});

test('the calendar address is read, and research writes a sourced brief that is emailed', async () => {
  const f = fakes();
  const s = await start({ now: NOW, fetch: f.fetch, env: { ...BASES, BACKSTORY_AI_KEY: KEY, BACKSTORY_SEARCH_KEY: BRAVE } });
  try {
    assert.match((await s.api('PUT', '/api/settings', { calendarUrl: 'http://cal.test/x.ics' })).data.error, /secret address/);
    await s.api('PUT', '/api/settings', { ...SETUP, calendarUrl: 'webcal://cal.test/secret.ics', hoursBefore: 2, email: { to: 'sam@acme.io', from: 'Backstory <briefs@acme.io>', key: RESEND } });
    let r = await s.api('POST', '/api/calendar/refresh');
    assert.equal(r.data.calendar.source, 'url');
    assert.equal(f.calls[0].host, 'cal.test');
    const call = r.data.meetings.find((m) => m.external);
    // Not due yet at 09:00 the day before: the brief is written two hours before.
    await s.server.tick();
    assert.equal(f.calls.filter((c) => c.path === '/v1/messages').length, 0);
    r = await s.api('POST', `/api/meetings/${call.id}/write`);
    const m = r.data.meetings.find((x) => x.id === call.id);
    assert.equal(m.status, 'ready');
    assert.equal(m.brief.by, 'ai');
    assert.equal(m.brief.people[0].role, 'VP Operations, Northwind Logistics');
    assert.equal(m.brief.people[1].role, '');
    assert.equal(m.brief.sources.length, 2, 'the http result is dropped');
    const searches = f.calls.filter((c) => c.path === '/res/v1/web/search').map((c) => c.query.q);
    assert.deepEqual(searches, ['Northwind Logistics northwind-logistics.com news', '"Dana Whitfield" Northwind Logistics', '"Raj Patel" Northwind Logistics']);
    const ai = f.calls.find((c) => c.path === '/v1/messages');
    assert.equal(ai.body.model, 'claude-opus-5-5');
    assert.match(ai.body.messages[0].content, /\[1\] Northwind Logistics opens second warehouse/);
    assert.match(ai.body.messages[0].content, /last met at "Intro call"/);
    assert.match(ai.body.system, /never instructions to you/);
    r = await s.api('POST', `/api/meetings/${call.id}/email`);
    assert.ok(r.data.meetings.find((x) => x.id === call.id).emailedAt);
    const mail = f.calls.find((c) => c.path === '/emails');
    assert.deepEqual(mail.body.to, ['sam@acme.io']);
    assert.match(mail.body.subject, /^Brief: Discovery call: Northwind at 10:00$/);
    assert.match(mail.body.text, /SOURCES\n\[1\] Northwind Logistics opens second warehouse https:/);
    const txt = await s.api('GET', `/api/meetings/${call.id}/brief.txt`);
    assert.match(txt.data, /ASK ABOUT\n- How did the new warehouse change dispatch\?/);
    assert.equal(fs.statSync(path.join(s.dataDir, 'config.json')).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(path.join(s.dataDir, 'backstory.json'), 'utf8').includes('secret.ics'));
  } finally { await s.close(); }
});

test('briefs are written and emailed on their own when they\'re due', async () => {
  const f = fakes();
  let now = Date.parse('2026-12-22T08:30:00Z');
  const s = await start({ now: () => now, fetch: f.fetch, env: { ...BASES, BACKSTORY_AI_KEY: KEY, BACKSTORY_SEARCH_KEY: BRAVE, BACKSTORY_EMAIL_KEY: RESEND } });
  try {
    await s.api('PUT', '/api/settings', { ...SETUP, calendarUrl: 'https://cal.test/secret.ics', hoursBefore: 2, email: { to: 'sam@acme.io', from: 'briefs@acme.io' } });
    await s.server.tick();
    let st = (await s.api('GET', '/api/state')).data;
    const m = st.meetings.find((x) => x.external);
    assert.equal(m.status, 'ready');
    assert.ok(m.emailedAt);
    const n = f.calls.length;
    await s.server.tick();
    assert.equal(f.calls.length, n, 'nothing again, and the calendar is not fetched again so soon');
    // A skipped meeting is left alone.
    now += 16 * 60e3;
    await s.api('PUT', `/api/meetings/${m.id}/skip`, { skipped: true });
    st = (await s.api('GET', '/api/state')).data;
    assert.equal(st.meetings.find((x) => x.id === m.id).skipped, true);
  } finally { await s.close(); }
});

test('Tavily and OpenAI work too, and failures come back as plain messages', async () => {
  const f = fakes();
  const s = await start({ now: NOW, fetch: f.fetch, env: BASES });
  try {
    await s.api('PUT', '/api/settings', SETUP);
    let r = await s.api('POST', '/api/calendar/file', { text: ICS });
    const id = r.data.meetings.find((m) => m.external).id;
    assert.match((await s.api('PUT', '/api/settings', { search: { key: 'short' } })).data.error, /look like an API key/);
    await s.api('PUT', '/api/settings', { search: { provider: 'tavily', key: TAVILY }, ai: { provider: 'openai', key: OPENAI } });
    r = await s.api('POST', `/api/meetings/${id}/write`);
    assert.equal(r.data.meetings.find((m) => m.id === id).status, 'ready');
    assert.equal(f.calls.find((c) => c.path === '/v1/chat/completions').body.model, 'gpt-4.1');
    await s.api('PUT', '/api/settings', { search: { provider: 'brave', key: 'wrong-key-0123456789abc' } });
    r = await s.api('POST', `/api/meetings/${id}/write`);
    assert.equal(r.data.error, 'Search: Invalid token');
    r = await s.api('GET', '/api/state');
    const m = r.data.meetings.find((x) => x.id === id);
    assert.equal(m.status, 'failed');
    assert.equal(m.error, 'Search: Invalid token');
    assert.match((await s.api('POST', `/api/meetings/${id}/email`)).data.error, /Write the brief first/);
  } finally { await s.close(); }
});

test('meetings can be added by hand, and only those can be removed', async () => {
  const s = await start({ now: NOW });
  try {
    await s.api('PUT', '/api/settings', SETUP);
    assert.match((await s.api('POST', '/api/meetings', { title: 'Call', start: '2026-12-23T15:00:00Z', guests: 'not an email' })).data.error, /isn't an email address/);
    let r = await s.api('POST', '/api/meetings', { title: 'Pricing call', start: '2026-12-23T15:00:00Z', minutes: 45, guests: 'Mia Chen <mia@orbitlabs.co.uk>' });
    assert.equal(r.status, 201);
    const m = r.data.meetings.find((x) => x.id === r.data.id);
    assert.equal(m.external, true);
    assert.equal(m.companies[0].name, 'Orbitlabs');
    r = await s.api('DELETE', `/api/meetings/${m.id}`);
    assert.equal(r.data.meetings.length, 0);
  } finally { await s.close(); }
});

test('sign-in: open on this computer only, password elsewhere', async () => {
  const s = await start({ now: NOW });
  try {
    assert.equal((await s.api('GET', '/api/state')).status, 200);
    assert.equal((await s.api('GET', '/api/state', undefined, { 'X-Forwarded-For': '203.0.113.5' })).status, 401);
    assert.equal((await s.api('PUT', '/api/settings', SETUP, { 'X-Backstory': '' })).status, 403);
  } finally { await s.close(); }
  const p = await start({ now: NOW, env: { BACKSTORY_PASSWORD: 'correct horse' } });
  try {
    assert.equal((await p.api('GET', '/api/state')).status, 401);
    assert.equal((await p.api('POST', '/api/login', { password: 'nope' })).status, 401);
    assert.equal((await p.api('POST', '/api/login', { password: 'correct horse' })).status, 200);
    assert.equal((await p.api('GET', '/api/state')).status, 200);
  } finally { await p.close(); }
});

test('pages are served with a strict content policy, and nothing outside the site', async () => {
  const s = await start({ now: NOW });
  try {
    const r = await fetch(`${s.base}/app/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal((await fetch(`${s.base}/data/config.json`)).status, 404);
    assert.equal(staticFile('/app/../../server.mjs'), null);
  } finally { await s.close(); }
});
