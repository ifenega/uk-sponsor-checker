import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildIndex } from '../extension/lib/build-index.js';
import { createMatcher, jaroWinkler } from '../extension/lib/search.js';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const { index } = buildIndex(await read('register-sample.csv'), { minRows: 1 });
const { lookup } = createMatcher(index);
const fixtures = JSON.parse(await read('fixtures.json'));

// Exact percentages depend on how common words are across the whole register,
// so they are checked by "npm run eval". The sample proves status and best match.
for (const { query, status, top } of fixtures) {
  test(`"${query}" is ${status}${top ? `: ${top}` : ''}`, () => {
    const result = lookup(query);
    assert.equal(result.status, status);
    if (top) assert.equal(result.matches[0].name, top);
  });
}

test('only results with a match carry a percentage', () => {
  for (const { query } of fixtures) {
    const { status, confidence, matches } = lookup(query);
    if (status === 'LICENSED' || status === 'POSSIBLE') {
      assert.ok(confidence >= 30 && confidence <= 100, query);
      assert.equal(confidence, matches[0].confidence);
    } else assert.equal(confidence, null, query);
  }
});

test('matches are listed best first', () => {
  for (const { query } of fixtures) {
    const scores = lookup(query).matches.map(({ confidence }) => confidence);
    assert.deepEqual(scores, scores.toSorted((a, b) => b - a), query);
  }
});

test('closer names score higher', () => {
  const score = (query) => lookup(query).confidence;
  assert.ok(score('Google (UK) Limited') > score('Google'));
  assert.ok(score('Google') > score('Monzo'));
  assert.ok(score('Monzo') > score('Apple'));
});

test('a shared one-word name reports the other sponsors', () => {
  const { relatedTotal, related } = lookup('Wise');
  assert.ok(relatedTotal > 10);
  assert.ok(related.every(({ name }) => /^wise\b/i.test(name)));
});

test('a one-word trading name is never confirmed', () => {
  const { index: tiny } = buildIndex(
    'Organisation Name,Town/City,County,Type & Rating,Route\nMaxico Uk limited t/a The Amazon,London,,Worker (A rating),Skilled Worker\n',
    { minRows: 1 },
  );
  const result = createMatcher(tiny).lookup('Amazon');
  assert.equal(result.status, 'POSSIBLE');
  assert.equal(result.confidence, 60);
  assert.equal(result.matches[0].tradingName, 'The Amazon');
});

test('a shared trading name does not confirm a different legal entity', () => {
  const rows = ['Subway,Hatfield', 'Alpha Foods Ltd T/A Subway,Leeds', 'Beta Foods Ltd T/A Subway,York'];
  const { index: tiny } = buildIndex(
    ['Organisation Name,Town/City,County,Type & Rating,Route', ...rows.map((row) => `${row},,Worker (A rating),Skilled Worker`)].join('\n'),
    { minRows: 1 },
  );
  const find = createMatcher(tiny).lookup;
  const unlisted = find('Titan Foods Ltd t/a Subway');
  assert.equal(unlisted.status, 'POSSIBLE');
  assert.ok(unlisted.confidence <= 60);
  assert.equal(find('Alpha Foods Ltd t/a Subway').status, 'LICENSED');
  const brand = find('Subway');
  assert.ok(brand.confidence < 97, 'sharing a name lowers the percentage');
  assert.equal(brand.relatedTotal, 2);
});

test('routes and ratings are reported', () => {
  const { index: tiny } = buildIndex(
    [
      'Organisation Name,Town/City,County,Type & Rating,Route',
      'Two Routes Ltd,Leeds,,Worker (A rating),Global Business Mobility: Graduate Trainee',
      ' Two Routes Ltd ,LEEDS,,Worker (A rating),Skilled Worker',
      'Choir Trust,York,,Temporary Worker (A rating),Charity Worker ',
      'Slipping Ltd,Hull,,Worker (B rating),Skilled Worker',
      '"Comma, Quote ""Q"" Ltd",Bath,,Worker (A rating),Skilled Worker',
    ].join('\r\n'),
    { minRows: 1 },
  );
  const find = createMatcher(tiny).lookup;
  assert.deepEqual(find('Two Routes').matches[0].routes, ['Skilled Worker', 'Global Business Mobility: Graduate Trainee']);
  assert.equal(find('Choir Trust').matches[0].skilledWorker, false);
  assert.equal(find('Slipping').matches[0].bRated, true);
  assert.equal(find('Two Routes').matches[0].bRated, false);
  assert.equal(find('Comma Quote Q').matches[0].name, 'Comma, Quote "Q" Ltd');
});

test('names that collide with built-in object properties are safe', () => {
  for (const query of ['constructor', '__proto__', 'toString']) assert.doesNotThrow(() => lookup(query));
});

test('Jaro-Winkler matches published reference values', () => {
  assert.equal(jaroWinkler('martha', 'marhta').toFixed(3), '0.961');
  assert.equal(jaroWinkler('dixon', 'dicksonx').toFixed(3), '0.813');
  assert.equal(jaroWinkler('dwayne', 'duane').toFixed(3), '0.840');
  assert.equal(jaroWinkler('abc', 'xyz'), 0);
});
