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

// ---- Pages that were already open ----

// Chrome adds the content script only to pages loaded after the extension starts. Without this,
// tabs opened before it was installed, updated or switched on would need a refresh.

/** Make sure highlighting works in a tab, adding the content script if it is missing. */
async function ensureRunning(tabId) {
  const isRunning = await chrome.tabs.sendMessage(tabId, { type: 'PING' }).catch(() => false);
  if (isRunning) return;
  const { js } = chrome.runtime.getManifest().content_scripts[0];
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: js, injectImmediately: true });
}

async function startInOpenTabs() {
  // Session storage is emptied when the browser or the extension restarts, but not when only this worker does.
  const { started } = await chrome.storage.session.get('started');
  if (started) return;
  await chrome.storage.session.set({ started: true });
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'], discarded: false });
  // Some pages refuse, such as the Chrome Web Store. One tab must not hold up the others.
  for (const { id } of tabs) ensureRunning(id).catch(() => {});
}
startInOpenTabs();

// ---- Main switch ----

async function showSwitch() {
  const { enabled } = await chrome.storage.local.get({ enabled: true });
  await chrome.action.setBadgeBackgroundColor({ color: '#646465' });
  await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
  await chrome.action.setBadgeText({ text: enabled ? '' : 'OFF' });
  await chrome.action.setTitle({ title: enabled ? 'Check a UK visa sponsor' : 'Check a UK visa sponsor (highlighting is off)' });
}
showSwitch();
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.enabled) showSwitch(); });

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

const isExtensionPage = (sender) => Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));

const handlers = {
  async CHECK_SPONSOR({ query }) {
    const { matcher, meta } = await getRegister();
    updateIfDue(); // not awaited: the answer should not wait for a download
    return { ...matcher.lookup(String(query).slice(0, 200)), registerDate: meta.registerDate };
  },
  GET_STATUS: getStatus,
  async UPDATE_NOW(_message, sender) {
    if (!isExtensionPage(sender)) throw new Error('Not allowed from a web page.');
    await updateRegister();
    return getStatus();
  },
  async ENSURE_RUNNING({ tabId }, sender) {
    if (!isExtensionPage(sender)) throw new Error('Not allowed from a web page.');
    // Refused on pages Chrome protects, which is not worth reporting: the popup's search still works there.
    return { running: await ensureRunning(tabId).then(() => true, () => false) };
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

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'check-selection' || !tab?.id) return;
  try {
    await ensureRunning(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: 'CHECK_SELECTION' });
  } catch {
    // Chrome does not allow extensions on its own pages or the Web Store.
  }
});
