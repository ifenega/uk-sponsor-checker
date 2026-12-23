// Decides whether a newer register exists and, if so, builds a replacement index.
// Never touches stored data itself: a failure throws, and the caller keeps what it has.

import { buildIndex } from './build-index.js';
import { RULES_VERSION } from './normalize.js';
import { downloadCsv, findLatestRelease } from './register-source.js';

/**
 * @param current meta of the index in use, or null when there is none
 * @returns null when already up to date, otherwise { index, meta, csvText }
 */
export async function fetchUpdate(current, { fetchFn = fetch, now = () => new Date(), minRows } = {}) {
  const release = await findLatestRelease(fetchFn);
  if (current && current.csvUrl === release.csvUrl && current.rulesVersion === RULES_VERSION) return null;

  const { text, sha256 } = await downloadCsv(release.csvUrl, fetchFn);
  const { index, rowCount, sponsorCount } = buildIndex(text, {
    previousRowCount: current?.rowCount,
    minRows,
  });
  const meta = {
    ...release,
    rulesVersion: RULES_VERSION,
    rowCount,
    sponsorCount,
    sha256,
    builtAt: now().toISOString(),
  };
  return { index, meta, csvText: text };
}

/** Pick the newer usable copy. A download built under other matching rules is not usable. */
export function chooseCopy(bundled, downloaded) {
  if (!downloaded || downloaded.rulesVersion !== RULES_VERSION) return 'bundled';
  return Date.parse(downloaded.publishedAt) > Date.parse(bundled.publishedAt) ? 'downloaded' : 'bundled';
}
