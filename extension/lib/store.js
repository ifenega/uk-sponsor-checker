// Keeps the downloaded register in IndexedDB. chrome.storage.local is capped at 10 MB,
// and the index alone is about 9 MB.

const DB_NAME = 'register';
const STORE = 'current';

const finished = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function openDb() {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return finished(request);
}

async function read(key) {
  const db = await openDb();
  try {
    return await finished(db.transaction(STORE).objectStore(STORE).get(key));
  } finally {
    db.close();
  }
}

export const readDownloadedMeta = () => read('meta');
export const readDownloadedIndex = async () => JSON.parse(await read('index'));

/** Replaces both records in one transaction, so a failure leaves the old pair intact. */
export async function saveDownloaded({ index, meta }) {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, 'readwrite');
    // Stored as text: parsing one string is quicker than restoring 260,000 small arrays.
    transaction.objectStore(STORE).put(JSON.stringify(index), 'index');
    transaction.objectStore(STORE).put(meta, 'meta');
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}
