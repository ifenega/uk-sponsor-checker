// Service worker: answers lookups and keeps the register current.
// Chrome stops it when idle, so everything here can be rebuilt from disk.

import { createMatcher } from './lib/search.js';
import { readDownloadedIndex, readDownloadedMeta, saveDownloaded } from './lib/store.js';
import { chooseCopy, fetchUpdate } from './lib/updater.js';

const HOUR = 60 * 60 * 1000;
const CHECK_EVERY = 24 * HOUR;
const RETRY_AFTER = HOUR; // after a failed check, for example while offline
const ALARM = 'register-check';

// ---- Register in use ----

let loading; // Promise of { matcher, meta }
let updating; // Promise while a check is running

const readBundled = async (file) => (await fetch(chrome.runtime.getURL(`data/${file}`))).json();

async function loadRegister() {
  const bundledMeta = await readBundled('meta.json');
  try {
    const meta = await readDownloadedMeta();
    if (chooseCopy(bundledMeta, meta) === 'downloaded') {
      return { matcher: createMatcher(await readDownloadedIndex()), meta };
    }
  } catch (error) {
    console.warn('Downloaded register unreadable, using the bundled copy.', error);
  }
  return { matcher: createMatcher(await readBundled('sponsors.json')), meta: bundledMeta };
}

function getRegister() {
  loading ??= loadRegister().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

// ---- Updates ----

const readCheckState = async () => (await chrome.storage.local.get('check')).check ?? {};

function updateRegister() {
  updating ??= runUpdate().finally(() => { updating = undefined; });
  return updating;
}

async function runUpdate() {
  // A slow download does not count as activity, so Chrome could stop the worker mid-way.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  const attemptedAt = Date.now();
  try {
    const { meta } = await getRegister();
    const update = await fetchUpdate(meta);
    if (update) {
      await saveDownloaded(update);
      loading = Promise.resolve({ matcher: createMatcher(update.index), meta: update.meta });
    }
    await chrome.storage.local.set({ check: { attemptedAt, succeededAt: Date.now(), error: null } });
  } catch (error) {
    console.warn('Register update failed.', error);
    const { succeededAt } = await readCheckState();
    const offline = error instanceof TypeError || error.name === 'TimeoutError';
    const reason = offline ? 'Could not reach GOV.UK.' : error.message;
    await chrome.storage.local.set({ check: { attemptedAt, succeededAt, error: reason } });
  } finally {
    clearInterval(keepAlive);
  }
}

async function updateIfDue() {
  const { attemptedAt = 0, succeededAt = 0 } = await readCheckState();
  const now = Date.now();
  if (now - succeededAt >= CHECK_EVERY && now - attemptedAt >= RETRY_AFTER) await updateRegister();
}

// The alarm is hourly so a missed or failed check is picked up soon. updateIfDue keeps it to one a day.
async function ensureAlarm() {
  if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
}
ensureAlarm();
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) updateIfDue(); });
chrome.runtime.onStartup.addListener(updateIfDue);

// ---- Messages ----

async function getStatus() {
  const [{ meta }, check] = await Promise.all([getRegister(), readCheckState()]);
  return {
    registerDate: meta.registerDate,
    sponsorCount: meta.sponsorCount,
    checkedAt: check.succeededAt ?? null,
    error: check.error ?? null,
    updating: Boolean(updating),
  };
}

const handlers = {
  async CHECK_SPONSOR({ query }) {
    const { matcher, meta } = await getRegister();
    updateIfDue(); // not awaited: the answer should not wait for a download
    return { ...matcher.lookup(String(query).slice(0, 200)), registerDate: meta.registerDate };
  },
  GET_STATUS: getStatus,
  async UPDATE_NOW(_message, sender) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) throw new Error('Not allowed from a web page.');
    await updateRegister();
    return getStatus();
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = Object.hasOwn(handlers, message?.type) && handlers[message.type];
  if (!handler) return false;
  handler(message, sender).then(
    (data) => sendResponse({ data }),
    (error) => {
      console.error(error);
      sendResponse({ error: error.message });
    },
  );
  return true; // the response is asynchronous
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'check-selection' || !tab?.id) return;
  // Pages without the content script (Chrome's own pages, the Web Store) have no receiver.
  chrome.tabs.sendMessage(tab.id, { type: 'CHECK_SELECTION' }).catch(() => {});
});
