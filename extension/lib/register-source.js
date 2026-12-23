// Finds and downloads the current register from GOV.UK.

export const REGISTER_API =
  'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers';
const CSV_HOST = 'assets.publishing.service.gov.uk';

function assertCsvUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== CSV_HOST) {
    throw new Error(`GOV.UK linked to an unexpected address (${url.hostname}).`);
  }
}

/** Ask GOV.UK which CSV is current. The address changes with every release. */
export async function findLatestRelease(fetchFn = fetch) {
  const response = await fetchFn(REGISTER_API, { cache: 'no-cache', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`GOV.UK returned an error (${response.status}).`);
  const page = await response.json();
  const file = page.details?.attachments?.find(
    (item) => item.content_type === 'text/csv' && /worker/i.test(item.title ?? ''),
  );
  if (!file?.url || !page.public_updated_at) throw new Error('GOV.UK did not list a register file.');
  assertCsvUrl(file.url);
  return {
    csvUrl: file.url,
    publishedAt: page.public_updated_at,
    registerDate: file.filename?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? page.public_updated_at.slice(0, 10),
  };
}

export async function downloadCsv(csvUrl, fetchFn = fetch) {
  assertCsvUrl(csvUrl);
  const response = await fetchFn(csvUrl, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`The register download failed (${response.status}).`);
  if (response.url) assertCsvUrl(response.url); // where any redirect ended up
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return {
    text: new TextDecoder('utf-8').decode(bytes),
    sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  };
}
