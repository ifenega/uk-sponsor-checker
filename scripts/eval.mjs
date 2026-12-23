// Accuracy and speed checks against the full register bundled with the extension.
//   npm run eval                    2,000 hidden names
//   npm run eval -- --samples 500   fewer, for a quick look

import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createMatcher } from '../extension/lib/search.js';

const { values } = parseArgs({ options: { samples: { type: 'string', default: '2000' } } });
const samples = Number(values.samples);

const LIMITS = { hiddenLicensed: 0.03, p95Ms: 10, coldLoadMs: 150, confidencePoints: 3 };
let failed = false;
const check = (label, ok, detail) => {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
};

const json = await readFile(new URL('../extension/data/sponsors.json', import.meta.url), 'utf8');
const loadStart = performance.now();
const index = JSON.parse(json);
const { lookup } = createMatcher(index);
lookup('Google');
const coldLoad = performance.now() - loadStart;
check('Cold load and first lookup', coldLoad < LIMITS.coldLoadMs, `${coldLoad.toFixed(0)} ms`);

const fixtures = JSON.parse(await readFile(new URL('../tests/fixtures.json', import.meta.url), 'utf8'));
const wrong = fixtures.flatMap(({ query, status, top, confidence }) => {
  const result = lookup(query);
  const problems = [];
  if (result.status !== status) problems.push(`status ${result.status}, expected ${status}`);
  if (top && result.matches[0]?.name !== top) problems.push(`top match ${result.matches[0]?.name}, expected ${top}`);
  if (confidence && !(Math.abs(result.confidence - confidence) <= LIMITS.confidencePoints)) {
    problems.push(`${result.confidence}%, expected about ${confidence}%`);
  }
  return problems.map((problem) => `      "${query}": ${problem}`);
});
check('Named examples', wrong.length === 0, `${fixtures.length} checked`);
if (wrong.length) console.log(wrong.join('\n'));

// Hide a real sponsor, then look up its exact name. Anything still reported as
// LICENSED is a different register entry that the matcher treats as the same firm.
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const counts = {};
const timings = [];
const licensed = [];
for (let i = 0; i < samples; i++) {
  const ignoreOrg = Math.floor(random() * index.orgs.length);
  const [name, townId] = index.orgs[ignoreOrg];
  const start = performance.now();
  const result = lookup(name, { ignoreOrg });
  timings.push(performance.now() - start);
  counts[result.status] = (counts[result.status] ?? 0) + 1;
  if (result.status === 'LICENSED') {
    const [match] = result.matches;
    licensed.push(`${name} (${index.towns[townId]}) -> ${match.name}${match.tradingName ? ` t/a ${match.tradingName}` : ''} (${match.town})`);
  }
}
timings.sort((a, b) => a - b);
const p95 = timings[Math.floor(samples * 0.95)];
const rate = licensed.length / samples;
check('Hidden names still LICENSED', rate <= LIMITS.hiddenLicensed, `${licensed.length} of ${samples} (${(rate * 100).toFixed(1)}%)`);
check('Lookup time, 95th percentile', p95 < LIMITS.p95Ms, `${p95.toFixed(1)} ms (slowest ${timings.at(-1).toFixed(1)} ms)`);
console.log(`      Hidden-name results: ${JSON.stringify(counts)}`);
if (licensed.length) console.log(`      Licensed while hidden, for review:\n${licensed.map((line) => `        ${line}`).join('\n')}`);
process.exitCode = failed ? 1 : 0;
