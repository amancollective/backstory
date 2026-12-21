import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserEngine } from '../scripts/build-engine.mjs';
import { ICS } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the browser copy of the code is up to date (run "npm run build" if this fails)', () => {
  assert.equal(fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'), browserEngine());
});

test('the browser copy reads calendars and keeps briefs like the server', () => {
  const window = {};
  new Function('window', 'crypto', 'btoa', fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'))(window, globalThis.crypto, globalThis.btoa);
  const E = window.BackstoryEngine;
  const store = new E.Store('demo', { now: () => Date.parse('2026-12-21T09:00:00Z') });
  E.handle(store, 'PUT', '/api/settings', { mine: 'acme.io', me: 'sam@acme.io' });
  assert.equal(E.handle(store, 'POST', '/api/calendar/file', { text: ICS }).status, 200);
  const st = E.appState(store);
  assert.equal(st.meetings.filter((m) => m.external).length, 1);
  assert.equal(E.handle(store, 'GET', '/api/nothing', {}), null);
});

test('the app builds its pages without inserting HTML from data', () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(fs.readFileSync(path.join(root, 'site/app/app.js'), 'utf8')));
});
