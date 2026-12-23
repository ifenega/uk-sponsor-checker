import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { RULES_VERSION } from '../extension/lib/normalize.js';
import { createMatcher } from '../extension/lib/search.js';
import { chooseCopy, fetchUpdate } from '../extension/lib/updater.js';

const sample = await readFile(new URL('register-sample.csv', import.meta.url), 'utf8');
const sampleRows = sample.trimEnd().split('\n').length - 1;
const CSV_URL = 'https://assets.publishing.service.gov.uk/media/new/register_2026-12-23.csv';
const current = {
  csvUrl: 'https://assets.publishing.service.gov.uk/media/old/register_2026-12-22.csv',
  publishedAt: '2026-12-22T11:39:17+00:00',
  rulesVersion: RULES_VERSION,
  rowCount: sampleRows,
};

/** A stand-in for GOV.UK that records what was requested. */
function govUk({ csv = sample, csvUrl = CSV_URL, apiStatus = 200, csvStatus = 200, attachments } = {}) {
  const requests = [];
  const fetchFn = async (url) => {
    requests.push(String(url));
    if (!String(url).startsWith('https://www.gov.uk/api/')) return new Response(csv, { status: csvStatus });
    const page = {
      public_updated_at: '2026-12-23T09:00:00+00:00',
      details: {
        attachments: attachments ?? [
          { content_type: 'application/pdf', title: 'Worker guidance', url: 'https://example.org/a.pdf' },
          { content_type: 'text/csv', title: 'Register of Worker sponsors', url: csvUrl, filename: 'register_2026-12-23.csv' },
        ],
      },
    };
    return new Response(JSON.stringify(page), { status: apiStatus });
  };
  return { fetchFn, requests };
}
const update = (site, from = current) => fetchUpdate(from, { fetchFn: site.fetchFn, minRows: 1 });

test('no new release: nothing is downloaded', async () => {
  const site = govUk({ csvUrl: current.csvUrl });
  assert.equal(await update(site), null);
  assert.equal(site.requests.length, 1);
});

test('new release: returns a working index and its details', async () => {
  const { index, meta } = await update(govUk());
  assert.equal(createMatcher(index).lookup('Google').status, 'LICENSED');
  assert.equal(meta.registerDate, '2026-12-23');
  assert.equal(meta.csvUrl, CSV_URL);
  assert.equal(meta.rowCount, sampleRows);
  assert.match(meta.sha256, /^[0-9a-f]{64}$/);
});

test('same release but older matching rules: rebuilt', async () => {
  assert.ok(await update(govUk({ csvUrl: current.csvUrl }), { ...current, rulesVersion: RULES_VERSION - 1 }));
});

test('bad responses are rejected with a readable reason', async (t) => {
  const offline = { fetchFn: async () => { throw new TypeError('Failed to fetch'); } };
  const lines = sample.split('\n');
  const cases = {
    offline: [offline, /Failed to fetch/],
    'GOV.UK error': [govUk({ apiStatus: 503 }), /returned an error \(503\)/],
    'download error': [govUk({ csvStatus: 404 }), /download failed \(404\)/],
    'no file listed': [govUk({ attachments: [] }), /did not list a register file/],
    'renamed column': [govUk({ csv: sample.replace('Route', 'Visa route') }), /different columns/],
    'HTML instead of CSV': [govUk({ csv: '<!doctype html><p>Sorry</p>' }), /different columns/],
    'sudden row drop': [govUk({ csv: lines.slice(0, Math.floor(lines.length / 2)).join('\n') }), /shrank from/],
    'malformed row': [govUk({ csv: `${sample}Broken Ltd,Leeds\n` }), /malformed row/],
    'link to another site': [govUk({ csvUrl: 'https://example.org/register.csv' }), /unexpected address \(example\.org\)/],
    'insecure link': [govUk({ csvUrl: CSV_URL.replace('https', 'http') }), /unexpected address/],
  };
  for (const [name, [site, reason]] of Object.entries(cases)) {
    await t.test(name, () => assert.rejects(update(site), reason));
  }
});

test('a register under 100,000 rows is rejected by default', async () => {
  await assert.rejects(fetchUpdate(null, { fetchFn: govUk().fetchFn }), /looks incomplete/);
});

test('the newer usable copy wins', () => {
  const newer = { ...current, publishedAt: '2026-12-23T09:00:00+00:00' };
  assert.equal(chooseCopy(current, null), 'bundled');
  assert.equal(chooseCopy(current, newer), 'downloaded');
  assert.equal(chooseCopy(newer, current), 'bundled');
  assert.equal(chooseCopy(current, { ...newer, rulesVersion: RULES_VERSION - 1 }), 'bundled');
});
