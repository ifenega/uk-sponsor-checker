// Company-name normalization. The index builder and the live lookup both use
// this file, so a name always reduces to the same key on both sides.

// Bump whenever a change here (or in build-index.js) alters the stored keys.
// Downloaded indexes built under another version are ignored and rebuilt.
export const RULES_VERSION = 1;

const ABBREVIATIONS = {
  limited: ['ltd', 'cyf', 'cyfyngedig'],
  company: ['co'],
  corporation: ['corp'],
  incorporated: ['inc'],
  international: ['int', 'intl'],
  technologies: ['tech', 'techs', 'technology'],
  services: ['svc', 'svcs', 'ser', 'service'],
  management: ['mgmt', 'managements'],
  holdings: ['hldg', 'hldgs'],
  group: ['grp'],
};

const FULL_WORD = new Map(
  Object.entries(ABBREVIATIONS).flatMap(([full, shorts]) => shorts.map((s) => [s, full])),
);

const PHRASES = [
  [/\bco[\s-]?op(erative)?\b/g, 'cooperative'],
  [/\blimited liability partnership\b/g, 'llp'],
  [/\bpublic limited company\b/g, 'plc'],
  [/\bunited kingdom\b/g, 'uk'],
];

// Words that describe the legal form, not the business. Dropped from the end only.
const LEGAL_WORDS = new Set([
  'limited', 'plc', 'llp', 'lp', 'llc', 'incorporated', 'corporation', 'company', 'gmbh', 'uk',
]);

// Short forms of a registered name. Keep this to names that mean the same firm;
// brand ownership (Meta -> Facebook UK) is a guess, and aliases show as confirmed.
const ALIASES = new Map([
  ['bcg', 'boston consulting group'],
  ['ey', 'ernst and young'],
  ['lse', 'london school of economics and political science'],
  ['mands', 'marks and spencer group'],
  ['pwc', 'pricewaterhousecoopers'],
  ['sainsburys', 'j sainsbury'],
  ['tcs', 'tata consultancy services'],
  ['ucl', 'university college london'],
]);

// Letters that Unicode decomposition does not split into a base letter.
const SPECIAL_LETTERS = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th' };

const TRADING_AS = /[\s(]*(?:\b|(?<=ltd|limited))(?:t\s?[/\\]\s?as?|trading\s+as)\b[\s.:]*/i;

/** Split "X Ltd T/A Y" into ["X Ltd", "Y"]. The first part is the legal name. */
export function splitTradingNames(name) {
  return name.split(TRADING_AS).map((part) => part.trim()).filter(Boolean);
}

/** Lowercase words with punctuation removed and abbreviations expanded. */
export function tokenize(name) {
  let text = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øæœßłđðþ]/g, (letter) => SPECIAL_LETTERS[letter])
    .replace(/&/g, ' and ')
    .replace(/[.'’‘`]/g, '');
  for (const [pattern, replacement] of PHRASES) text = text.replace(pattern, replacement);
  return text
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => FULL_WORD.get(word) ?? word);
}

/** The distinctive part of a name: no leading "the", no trailing legal words. */
export function coreTokens(tokens) {
  let start = 0;
  let end = tokens.length;
  while (end > 1 && LEGAL_WORDS.has(tokens[end - 1])) end--;
  if (end > 1 && tokens[end - 1] === 'and') end--; // "Smith & Co" -> "smith"
  if (end > 1 && tokens[0] === 'the') start = 1;
  return tokens.slice(start, end);
}

/** Core tokens for something a person highlighted or typed, with aliases expanded. */
export function queryTokens(tokens) {
  const core = coreTokens(tokens);
  const alias = ALIASES.get(core.join(''));
  return alias ? alias.split(' ') : core;
}
