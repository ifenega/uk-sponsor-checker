// Turns the Home Office CSV into the compact index the matcher reads.

import { RULES_VERSION, coreTokens, splitTradingNames, tokenize } from './normalize.js';

export const EXPECTED_COLUMNS = ['Organisation Name', 'Town/City', 'County', 'Type & Rating', 'Route'];
const MIN_ROWS = 100_000;
const MAX_ROW_DROP = 0.2;
// Words in at least this many names are stored with their count. The rest count as rare.
const COMMON_WORD_MIN = 20;

/** RFC 4180 parser: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') {
      row.push(field.endsWith('\r') ? field.slice(0, -1) : field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const clean = (value) => value.trim().replace(/\s+/g, ' ');

/** Throws if the file does not look like a complete register. */
export function validateRows(rows, { previousRowCount = 0, minRows = MIN_ROWS } = {}) {
  const header = (rows[0] ?? []).map(clean);
  if (header.length !== EXPECTED_COLUMNS.length || EXPECTED_COLUMNS.some((name, i) => header[i] !== name)) {
    throw new Error('The register has different columns than expected.');
  }
  const count = rows.length - 1;
  if (count < minRows) {
    throw new Error(`The register looks incomplete (${count.toLocaleString('en-GB')} rows).`);
  }
  if (count < previousRowCount * (1 - MAX_ROW_DROP)) {
    throw new Error(
      `The register shrank from ${previousRowCount.toLocaleString('en-GB')} to ${count.toLocaleString('en-GB')} rows.`,
    );
  }
  const malformed = rows.findIndex((row) => row.length !== EXPECTED_COLUMNS.length);
  if (malformed !== -1) throw new Error(`The register has a malformed row (line ${malformed + 1}).`);
}

/**
 * Index layout, kept as arrays because objects would double the file size:
 *   licences: [[type and rating, route], ...]
 *   towns:    [town, ...]
 *   orgs:     [[name, town number, [licence number, ...]], ...]
 *   keys:     [[core name, org number, name part], ...] sorted by core name without spaces.
 *             Name part 0 is the legal name, 1 and up are trading names.
 *   common:   { word: number of names containing it }
 */
export function buildIndex(csvText, options) {
  const rows = parseCsv(csvText);
  validateRows(rows, options);

  const licences = [];
  const licenceIds = new Map();
  const towns = [];
  const townIds = new Map();
  const orgs = new Map();
  const idFor = (ids, list, key, value) => {
    if (!ids.has(key)) ids.set(key, list.push(value) - 1);
    return ids.get(key);
  };

  for (const [rawName, rawTown, , rawType, rawRoute] of rows.slice(1)) {
    const name = clean(rawName);
    const town = clean(rawTown);
    if (!name) continue;
    const orgKey = `${name}|${town}`.toLowerCase();
    let org = orgs.get(orgKey);
    if (!org) orgs.set(orgKey, (org = [name, idFor(townIds, towns, town.toLowerCase(), town), []]));
    const licence = [clean(rawType), clean(rawRoute)];
    const licenceId = idFor(licenceIds, licences, licence.join('|'), licence);
    if (!org[2].includes(licenceId)) org[2].push(licenceId);
  }

  const orgList = [...orgs.values()];
  const entries = [];
  const wordCounts = new Map();
  orgList.forEach(([name], orgId) => {
    splitTradingNames(name).forEach((part, partId) => {
      const core = coreTokens(tokenize(part));
      if (!core.length) return;
      entries.push({ sortKey: core.join(''), entry: [core.join(' '), orgId, partId] });
      for (const word of new Set(core)) wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
    });
  });
  entries.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));

  return {
    index: {
      rulesVersion: RULES_VERSION,
      licences,
      towns,
      orgs: orgList,
      keys: entries.map(({ entry }) => entry),
      common: Object.fromEntries([...wordCounts].filter(([, count]) => count >= COMMON_WORD_MIN)),
    },
    rowCount: rows.length - 1,
    sponsorCount: orgList.length,
  };
}
