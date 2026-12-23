// Refreshes the register snapshot bundled with the extension.
//   npm run update-data                       download the latest release from GOV.UK
//   npm run update-data -- --force            rebuild even if the snapshot is current

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fetchUpdate } from '../extension/lib/updater.js';

const DATA = new URL('../extension/data/', import.meta.url);
const RAW = new URL('../data/raw/', import.meta.url);

const readMeta = async () => {
  try {
    return JSON.parse(await readFile(new URL('meta.json', DATA), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

const current = await readMeta();
const force = process.argv.includes('--force');
const update = await fetchUpdate(force && current ? { ...current, csvUrl: null } : current);

if (!update) {
  console.log(`Already up to date (register dated ${current.registerDate}).`);
} else {
  await mkdir(DATA, { recursive: true });
  await mkdir(RAW, { recursive: true });
  await writeFile(new URL(`register-${update.meta.registerDate}.csv`, RAW), update.csvText); // for inspection
  const json = JSON.stringify(update.index);
  await writeFile(new URL('sponsors.json', DATA), json);
  await writeFile(new URL('meta.json', DATA), `${JSON.stringify(update.meta, null, 2)}\n`);
  console.log(
    `Register dated ${update.meta.registerDate}: ${update.meta.rowCount.toLocaleString('en-GB')} rows, ` +
      `${update.meta.sponsorCount.toLocaleString('en-GB')} sponsors, ${(json.length / 1e6).toFixed(1)} MB index.`,
  );
}
