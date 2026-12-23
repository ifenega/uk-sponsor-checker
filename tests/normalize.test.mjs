import assert from 'node:assert/strict';
import test from 'node:test';
import { coreTokens, queryTokens, splitTradingNames, tokenize } from '../extension/lib/normalize.js';

const key = (name) => coreTokens(tokenize(name)).join('');

test('punctuation and spacing variants reduce to one key', () => {
  for (const name of ['J.P. Morgan', 'JP Morgan', 'JPMorgan', 'jp-morgan ltd']) assert.equal(key(name), 'jpmorgan');
  assert.equal(key('Rolls-Royce plc'), key('Rolls Royce'));
  assert.equal(key('Sainsbury’s'), key("Sainsbury's"));
  assert.equal(key('Co-op'), key('The Co-operative Ltd'));
});

test('abbreviations expand to the full word', () => {
  assert.deepEqual(tokenize('Acme Tech Svcs & Mgmt Co. Ltd'), [
    'acme', 'technologies', 'services', 'and', 'management', 'company', 'limited',
  ]);
  assert.deepEqual(tokenize('Foo Limited Liability Partnership'), ['foo', 'llp']);
});

test('only legal words at the end are dropped', () => {
  assert.deepEqual(coreTokens(tokenize('The Company of Cooks Ltd')), ['company', 'of', 'cooks']);
  assert.deepEqual(coreTokens(tokenize('Smith & Co (UK) Limited')), ['smith']);
  assert.deepEqual(coreTokens(tokenize('Limited')), ['limited']);
  assert.deepEqual(coreTokens(tokenize('The')), ['the']);
});

test('accents and special letters become plain letters', () => {
  assert.equal(key('Nestlé'), 'nestle');
  assert.equal(key('Ørsted'), 'orsted');
});

test('trading names split from the legal name in every form the register uses', () => {
  for (const joiner of [' T/A ', ' t/a: ', ' (t/a ', 'T/A ', ' t/as ', ' T/ A ', ' t\\a ', ' Trading as ', ' TRADING AS: ']) {
    assert.deepEqual(splitTradingNames(`Foo Ltd${joiner}Bar`), ['Foo Ltd', 'Bar'], joiner);
  }
  assert.deepEqual(splitTradingNames('Start Arts Ltd'), ['Start Arts Ltd']);
});

test('aliases apply only as a whole query', () => {
  assert.deepEqual(queryTokens(tokenize('PwC')), ['pricewaterhousecoopers']);
  assert.deepEqual(queryTokens(tokenize('EY Seren')), ['ey', 'seren']);
});
