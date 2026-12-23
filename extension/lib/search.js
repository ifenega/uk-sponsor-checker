// Looks a company name up in the index. Three passes, each only if the last found nothing:
//   1. same name (ignoring legal suffixes, punctuation and spacing)  -> LICENSED
//   2. sponsor names that start with the same words                  -> POSSIBLE
//   3. near-identical spelling                                       -> POSSIBLE

import { queryTokens, splitTradingNames, tokenize } from './normalize.js';

export const STATUS = {
  LICENSED: 'LICENSED',
  POSSIBLE: 'POSSIBLE',
  TOO_BROAD: 'TOO_BROAD',
  NOT_FOUND: 'NOT_FOUND',
  INVALID: 'INVALID', // nothing in the text that could be a name
};

const MIN_KEY_LENGTH = 2;
const MAX_STARTS_WITH = 50;
const MAX_RETURNED = 5;

const TYPO_MIN_KEY_LENGTH = 4;
const TYPO_MIN_SIMILARITY = 0.92;
const TYPO_MIN_WORD_SIMILARITY = 0.88;
const TYPO_MIN_LENGTH_RATIO = 0.75;

// Assumed number of names containing a word that is missing from the common-word table.
const RARE_WORD_COUNT = 3;

const SCORE = {
  identical: 100,
  sameName: 97,
  tradingNamePenalty: 3,
  oneWordTradingName: 60,
  startsWithBase: 50,
  startsWithCoverage: 40,
  startsWithMin: 30,
  crowdPenalty: 10, // times log10 of how many sponsors share the words
  typoMin: 50,
  typoRange: 35,
};

/** Jaro-Winkler similarity, 0 to 1. Rewards a shared start of up to four letters. */
export function jaroWinkler(a, b) {
  if (a === b) return 1;
  const reach = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const usedA = new Uint8Array(a.length);
  const usedB = new Uint8Array(b.length);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const end = Math.min(i + reach + 1, b.length);
    for (let j = Math.max(0, i - reach); j < end; j++) {
      if (usedB[j] || a[i] !== b[j]) continue;
      usedA[i] = usedB[j] = 1;
      matches++;
      break;
    }
  }
  if (!matches) return 0;

  let outOfOrder = 0;
  for (let i = 0, j = 0; i < a.length; i++) {
    if (!usedA[i]) continue;
    while (!usedB[j]) j++;
    if (a[i] !== b[j]) outOfOrder++;
    j++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - outOfOrder / 2) / matches) / 3;

  let prefix = 0;
  while (prefix < 4 && prefix < a.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function createMatcher({ licences, towns, orgs, keys, common }) {
  // The part of each key without spaces, filled in as it is needed.
  const compactKeys = new Array(keys.length);
  const compactKey = (i) => (compactKeys[i] ??= keys[i][0].replaceAll(' ', ''));

  const firstAtOrAfter = (target) => {
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (compactKey(middle) < target) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  const wordCount = (word) => (Object.hasOwn(common, word) ? common[word] : RARE_WORD_COUNT);
  const distinctiveness = (words) =>
    words.reduce((sum, word) => sum + Math.log(keys.length / wordCount(word)), 0);

  /** How many of `words` make up exactly `length` letters, or 0 if a word would be cut. */
  const wordsSpanning = (words, length) => {
    let letters = 0;
    for (let i = 0; i < words.length && letters < length; i++) {
      letters += words[i].length;
      if (letters === length) return i + 1;
    }
    return 0;
  };

  /** True when even the legal suffix matches, not just the core name. */
  const isIdentical = ([, orgId, partId], query) =>
    tokenize(splitTradingNames(orgs[orgId][0])[partId]).join('') === query.full;

  const scoreSameName = (entry, query, sharedWith) => {
    const isTradingName = entry[2] > 0;
    if (isTradingName && query.core.length === 1) return SCORE.oneWordTradingName;
    let score = isIdentical(entry, query) ? SCORE.identical : SCORE.sameName;
    if (isTradingName) score -= SCORE.tradingNamePenalty;
    return score - SCORE.crowdPenalty * Math.log10(1 + sharedWith);
  };

  const describe = ({ orgId, partId, score, kind }) => {
    const [name, townId, licenceIds] = orgs[orgId];
    const parts = splitTradingNames(name);
    const held = licenceIds.map((id) => ({ type: licences[id][0], route: licences[id][1] }));
    const isSkilled = ({ route }) => route === 'Skilled Worker';
    held.sort((a, b) => isSkilled(b) - isSkilled(a) || a.route.localeCompare(b.route));
    return {
      name: parts[0],
      tradingName: parts.slice(1).join(', ') || null,
      town: towns[townId],
      kind,
      confidence: Math.round(score),
      routes: [...new Set(held.map(({ route }) => route))],
      // "Tier 2 General" is what the Skilled Worker route was called before 2020.
      skilledWorker: held.some(({ route }) => route === 'Skilled Worker' || route === 'Tier 2 General'),
      bRated: held.some(({ type }) => /\(B\b/i.test(type)),
    };
  };

  /** Best score per organisation, highest first. */
  const rank = (hits) => {
    const best = new Map();
    for (const hit of hits) {
      if (!(best.get(hit.orgId)?.score >= hit.score)) best.set(hit.orgId, hit);
    }
    return [...best.values()].sort(
      (a, b) => b.score - a.score || orgs[a.orgId][0].localeCompare(orgs[b.orgId][0]),
    );
  };

  const result = (status, hits = [], related = []) => ({
    status,
    confidence: hits.length ? Math.round(hits[0].score) : null,
    total: hits.length,
    matches: hits.slice(0, MAX_RETURNED).map(describe),
    relatedTotal: related.length,
    related: related.slice(0, MAX_RETURNED).map(describe),
  });

  const asPossible = (found) => {
    const cap = (match) => ({ ...match, confidence: Math.min(match.confidence, SCORE.oneWordTradingName) });
    const matches = found.matches.map(cap);
    return { ...found, status: STATUS.POSSIBLE, confidence: matches[0].confidence, matches, related: found.related.map(cap) };
  };

  const findTypos = (query, ignoreOrg) => {
    const hits = [];
    if (query.key.length < TYPO_MIN_KEY_LENGTH) return hits;
    const initial = query.key[0];
    for (let i = firstAtOrAfter(initial); i < keys.length && compactKey(i)[0] === initial; i++) {
      const [core, orgId, partId] = keys[i];
      const key = compactKey(i);
      if (orgId === ignoreOrg) continue;
      const ratio = Math.min(key.length, query.key.length) / Math.max(key.length, query.key.length);
      if (ratio < TYPO_MIN_LENGTH_RATIO) continue;
      const similarity = jaroWinkler(query.key, key);
      if (similarity < TYPO_MIN_SIMILARITY) continue;
      const words = core.split(' ');
      if (Math.abs(words.length - query.core.length) > 1) continue;
      const everyWordClose =
        query.core.length === 1 ||
        query.core.every((word) => words.some((other) => jaroWinkler(word, other) >= TYPO_MIN_WORD_SIMILARITY));
      if (!everyWordClose) continue;
      const closeness = (similarity - TYPO_MIN_SIMILARITY) / (1 - TYPO_MIN_SIMILARITY);
      hits.push({ orgId, partId, kind: 'typo', score: SCORE.typoMin + SCORE.typoRange * closeness });
    }
    return hits;
  };

  const lookupOne = (text, ignoreOrg) => {
    const tokens = tokenize(text);
    const core = queryTokens(tokens);
    const query = { full: tokens.join(''), core, key: core.join('') };
    if (query.key.length < MIN_KEY_LENGTH || !/[a-z]/.test(query.key)) return result(STATUS.INVALID);

    const same = [];
    const startsWith = [];
    for (let i = firstAtOrAfter(query.key); i < keys.length && compactKey(i).startsWith(query.key); i++) {
      if (keys[i][1] === ignoreOrg) continue;
      if (compactKey(i) === query.key) same.push(keys[i]);
      else {
        const words = keys[i][0].split(' ');
        const covered = wordsSpanning(words, query.key.length);
        if (covered) startsWith.push({ entry: keys[i], words, covered });
      }
    }

    const candidates = new Set(startsWith.map(({ entry }) => entry[1])).size;
    const crowd = SCORE.crowdPenalty * Math.log10(Math.max(1, candidates));
    const startsWithHits = startsWith.map(({ entry: [, orgId, partId], words, covered }) => {
      const share = distinctiveness(words.slice(0, covered)) / distinctiveness(words);
      const score = SCORE.startsWithBase + SCORE.startsWithCoverage * share - crowd;
      return { orgId, partId, kind: 'startsWith', score: Math.max(SCORE.startsWithMin, score) };
    });

    // The more sponsors share a name, the less it proves: dozens of franchisees trade as
    // "Subway". A single word is also weakened by every longer name that starts with it.
    const sameOrgs = new Set(same.map((entry) => entry[1])).size;
    const sharedWith = Math.max(0, sameOrgs - 1) + (core.length === 1 ? candidates : 0);
    const sameHits = same.map((entry) => ({
      orgId: entry[1],
      partId: entry[2],
      kind: entry[2] > 0 ? 'tradingName' : 'sameName',
      score: scoreSameName(entry, query, sharedWith),
    }));
    // A one-word trading name proves little: "The Amazon" is a restaurant.
    const confirmed = sameHits.filter(({ partId }) => partId === 0 || core.length > 1);
    // "London" is not a confirmed match for "London & Co UK Ltd" when hundreds of sponsors share it.
    const isCommonWord = core.length === 1 && sharedWith > MAX_STARTS_WITH;
    const hasIdentical = same.some((entry) => entry[2] === 0 && isIdentical(entry, query));
    if (confirmed.length && (!isCommonWord || hasIdentical)) {
      const hits = rank(confirmed);
      const shown = new Set(hits.map(({ orgId }) => orgId));
      const others = rank([...sameHits, ...startsWithHits]).filter(({ orgId }) => !shown.has(orgId));
      return result(STATUS.LICENSED, hits, others);
    }
    if (candidates > MAX_STARTS_WITH) {
      const total = new Set([...same, ...startsWith.map(({ entry }) => entry)].map((entry) => entry[1])).size;
      return { ...result(STATUS.TOO_BROAD), total };
    }

    const possible = rank([...sameHits, ...startsWithHits]);
    if (possible.length) return result(STATUS.POSSIBLE, possible);

    const typos = rank(findTypos(query, ignoreOrg));
    return typos.length ? result(STATUS.POSSIBLE, typos) : result(STATUS.NOT_FOUND);
  };

  /**
   * @param text what the person highlighted or typed
   * @param ignoreOrg organisation number to pretend is missing (used by scripts/eval.mjs)
   */
  const lookup = (text, { ignoreOrg = -1 } = {}) => {
    const [legal, ...trading] = splitTradingNames(text).map((part) => lookupOne(part, ignoreOrg));
    if (!legal) return result(STATUS.INVALID);
    if (legal.status === STATUS.LICENSED || !trading.length) return legal;
    // "Titan Foods Ltd t/a Subway": if Titan Foods is not listed, some other firm that
    // trades as Subway is only a possibility.
    const other = trading.find(({ matches }) => matches.length);
    if (!other) return legal;
    return legal.status === STATUS.POSSIBLE ? legal : asPossible(other);
  };

  return { lookup, size: orgs.length };
}
