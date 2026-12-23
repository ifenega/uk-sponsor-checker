// Regenerates tests/register-sample.csv from the latest raw register in data/raw/.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { EXPECTED_COLUMNS, parseCsv } from '../extension/lib/build-index.js';

const RAW = new URL('../data/raw/', import.meta.url);
const NAMED =
  /^\W*(google|deloitte|pricewaterhousecoopers|j sainsbury|marks and spencer|university college london|tata consultancy|ernst & young|monzo|hsbc|tesco|barclays|goldman sachs|jpmorgan|dp morgan|amazon|wise|apple|revolut|rolls-royce|kpmg|booking\.com|the boston consulting|orsted power|co-operative group|accenture|reed)\b|caprinos pizza heywood|t\/a the amazon/i;
const LONDON = /^\W*london\b/i;

const latest = (await readdir(RAW)).filter((name) => /^register-.*\.csv$/.test(name)).sort().at(-1);
if (!latest) throw new Error('Run "npm run update-data" first.');
const [, ...rows] = parseCsv(await readFile(new URL(latest, RAW), 'utf8'));

let londonNames = 0;
const kept = rows.filter((row, i) => {
  if (LONDON.test(row[0])) return londonNames++ < 90;
  return NAMED.test(row[0]) || /B rating/.test(row[3]) || i % 400 === 0;
});
const quote = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
const csv = [EXPECTED_COLUMNS, ...kept].map((row) => row.map(quote).join(',')).join('\n');
await writeFile(new URL('../tests/register-sample.csv', import.meta.url), `${csv}\n`);
console.log(`${kept.length} rows from ${latest}`);
