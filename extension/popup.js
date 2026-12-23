// Manual lookup, the switch for the current site, and the state of the register.

const { CSS, el, render } = globalThis.SponsorResultView;
const $ = (id) => document.getElementById(id);
const DAY = 24 * 60 * 60 * 1000;
const OLD_AFTER_DAYS = 10; // the longest gap between releases in 2026 was 6 days

const sheet = new CSSStyleSheet();
sheet.replaceSync(CSS);
document.adoptedStyleSheets = [sheet];

async function ask(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.data) throw new Error(response?.error ?? 'The extension did not respond.');
  return response.data;
}

// ---- Lookup ----

let latestSearch = 0;
async function search() {
  const request = ++latestSearch;
  const query = $('query').value.trim();
  if (!query) return $('result').replaceChildren();
  let view;
  try {
    view = render(await ask({ type: 'CHECK_SPONSOR', query }));
  } catch (error) {
    view = el('p', 'notice', `Lookup failed: ${error.message}`);
  }
  if (request === latestSearch) $('result').replaceChildren(view);
}
let typing;
$('query').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(search, 120);
});

// ---- Site switch ----

const readDisabled = async () => (await chrome.storage.local.get('disabledSites')).disabledSites ?? [];

async function showSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = URL.canParse(tab?.url) ? new URL(tab.url) : null;
  if (!url || !/^https?:$/.test(url.protocol)) return; // Chrome's own pages have nothing to switch
  $('site-name').textContent = url.hostname;
  $('site-switch').checked = !(await readDisabled()).includes(url.hostname);
  $('site-row').hidden = false;
  $('site-switch').addEventListener('change', async ({ target }) => {
    const others = (await readDisabled()).filter((site) => site !== url.hostname);
    await chrome.storage.local.set({ disabledSites: target.checked ? others : [...others, url.hostname] });
  });
}

// ---- Register ----

const formatDate = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function describeCheck(checkedAt) {
  if (!checkedAt) return 'not checked for updates yet';
  const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(Date.now()) - midnight(checkedAt)) / DAY);
  return `checked ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}`;
}

function showStatus({ registerDate, sponsorCount, checkedAt, error, updating }) {
  const date = new Date(registerDate);
  const age = Math.floor((Date.now() - date) / DAY);
  $('register-date').textContent = `Register dated ${formatDate(date)} · ${describeCheck(checkedAt)}`;
  $('sponsor-count').textContent = `${sponsorCount.toLocaleString('en-GB')} licensed sponsors`;
  $('old-data').hidden = age <= OLD_AFTER_DAYS;
  $('old-data').textContent = `This register is ${age} days old. A firm that has lost its licence could still show as licensed.`;
  $('update-error').hidden = !error;
  $('update-error').textContent = `Last update failed: ${error} Still using the register below.`;
  $('update').disabled = updating;
  $('update').textContent = updating ? 'Updating…' : 'Update now';
}

function showStatusError(error) {
  $('update-error').hidden = false;
  $('update-error').textContent = `The register could not be loaded: ${error.message}`;
}

async function update() {
  $('update').disabled = true;
  $('update').textContent = 'Updating…';
  try {
    showStatus(await ask({ type: 'UPDATE_NOW' }));
    await search(); // the answer may have changed
  } catch (error) {
    showStatusError(error);
    $('update').disabled = false;
    $('update').textContent = 'Update now';
  }
}
$('update').addEventListener('click', update);

showSite();
ask({ type: 'GET_STATUS' }).then((status) => {
  showStatus(status);
  if (status.updating) update(); // joins the check already running, and shows its result
}, showStatusError);
