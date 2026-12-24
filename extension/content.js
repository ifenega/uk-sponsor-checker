// Watches for highlighted text and shows the result next to it.

(() => {
  // The background worker also adds this script to pages that were already open, so it can arrive twice.
  if (globalThis.sponsorCheckerRunning) return;
  globalThis.sponsorCheckerRunning = true;

  const { CSS, el, render } = globalThis.SponsorResultView;
  const MAX_SELECTION = 80;
  const GAP = 8; // space between the highlighted text and the card, and the window edge
  const MIN_FRAME = { width: 280, height: 160 }; // skip adverts and tracking frames

  const CARD_CSS = `
    ${CSS}
    .card {
      width: max-content; min-width: 240px; max-width: min(340px, calc(100vw - 16px));
      max-height: min(420px, calc(100vh - 16px)); overflow-y: auto; box-sizing: border-box; padding: 12px 14px;
      background: #E3F3F9; border: 1px solid #B0D0EC; border-radius: 16px;
      box-shadow: 0 1px 2px rgba(2, 4, 13, .08), 0 10px 28px rgba(27, 65, 83, .18);
      animation: appear .14s ease-out;
    }
    .close {
      flex: none; width: 24px; height: 24px; margin: -2px -6px -2px 0; padding: 0; border: 0; border-radius: 999px;
      background: transparent; color: #646465; font: 400 17px/1 system-ui, sans-serif; cursor: pointer;
    }
    .close:hover { background: #B0D0EC; color: #1B4153; }
    .sc-badge + .close { margin-left: auto; }
    .date { margin: 10px 0 0; color: #646465; font-size: 11px; }
    @keyframes appear { from { opacity: 0; transform: translateY(4px); } }
    @media (prefers-reduced-motion: reduce) { .card { animation: none; } }
  `;

  let host = null;
  let anchorRange = null;
  let latestRequest = 0;
  let enabled = false; // the main switch. Off until the saved setting has been read
  let siteEnabled = false;

  // ---- On/off switches ----

  /** The site in the address bar, even when this script runs inside an embedded frame. */
  const siteName = (() => {
    const outermost = [...(location.ancestorOrigins ?? [])].at(-1);
    return URL.canParse(outermost) ? new URL(outermost).hostname : location.hostname;
  })();
  async function readSwitches() {
    const saved = await chrome.storage.local.get({ enabled: true, disabledSites: [] });
    enabled = saved.enabled;
    siteEnabled = !saved.disabledSites.includes(siteName);
    if (!enabled || !siteEnabled) close();
  }
  readSwitches();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.enabled || changes.disabledSites)) readSwitches();
  });

  // ---- Reading the selection ----

  const isEditable = (node) => {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return Boolean(element?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])'));
  };

  function readSelection() {
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    if (isEditable(document.activeElement) || isEditable(selection.anchorNode)) return null;
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (!text || text.length > MAX_SELECTION) return null;
    return { text, range: selection.getRangeAt(0).cloneRange() };
  }

  // ---- Card ----

  function close() {
    host?.remove();
    host = null;
    anchorRange = null;
    latestRequest++;
  }

  // Inline !important is the one thing page styles such as "div { display: none !important }" cannot beat.
  function styleHost(styles) {
    for (const [name, value] of Object.entries(styles)) host.style.setProperty(name, value, 'important');
  }

  function place() {
    if (!host) return;
    const target = anchorRange.getBoundingClientRect();
    const isGone = !target.width && !target.height; // the page removed the text
    if (isGone || target.bottom < 0 || target.top > innerHeight) return close();
    const { width, height } = host.getBoundingClientRect();
    const below = target.bottom + GAP;
    const above = target.top - GAP - height;
    const top = below + height <= innerHeight - GAP || above < GAP ? below : above;
    const clamp = (value, size, limit) => Math.max(GAP, Math.min(value, limit - size - GAP));
    styleHost({ left: `${clamp(target.left, width, innerWidth)}px`, top: `${clamp(top, height, innerHeight)}px` });
  }

  function show(result, range) {
    close();
    anchorRange = range;
    host = document.createElement('uk-sponsor-card');
    styleHost({ all: 'initial', display: 'block', position: 'fixed', inset: 'auto', 'z-index': '2147483647' });

    const closeButton = el('button', 'close', '×');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close');
    closeButton.addEventListener('click', close);

    const card = el('div', 'card');
    card.setAttribute('role', 'status');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet(); // unlike a <style> tag, not subject to the page's security policy
    sheet.replaceSync(CARD_CSS);
    root.adoptedStyleSheets = [sheet];
    root.append(card);

    // Clicks on the card should not reach the page, where they might close a job panel.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    document.documentElement.append(host);
    // The top layer keeps the card above the page's own dialogs.
    host.popover = 'manual';
    host.showPopover();

    const date = new Date(result.registerDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    card.append(render(result, closeButton), el('p', 'sc date', `Register dated ${date}`));
    place();
  }

  // ---- Lookup ----

  async function check({ explicit }) {
    if (innerWidth < MIN_FRAME.width || innerHeight < MIN_FRAME.height) return;
    const selected = readSelection();
    if (!selected) return;
    const request = ++latestRequest;
    let response;
    try {
      response = await chrome.runtime.sendMessage({ type: 'CHECK_SPONSOR', query: selected.text });
    } catch (error) {
      if (!chrome.runtime?.id) stop(); // the extension was reloaded, so this copy is orphaned
      else console.warn('Sponsor check failed.', error);
      return;
    }
    if (request !== latestRequest) return; // a newer selection, or dismissed meanwhile
    if (!response?.data) return console.warn('Sponsor check failed.', response?.error);
    if (response.data.status === 'INVALID' && !explicit) return;
    show(response.data, selected.range);
  }

  const onMouseUp = (event) => {
    if (event.button !== 0 || !enabled || !siteEnabled || event.target === host) return;
    setTimeout(() => check({ explicit: false })); // let the browser finish updating the selection
  };
  const onMouseDown = (event) => { if (host && event.target !== host) close(); };
  const onKeyDown = (event) => {
    if (event.key !== 'Escape' || !host) return;
    event.preventDefault(); // Escape closes the card first, not the page's dialog behind it
    event.stopImmediatePropagation();
    close();
  };
  let placing = false;
  const onMove = () => {
    if (!host || placing) return;
    placing = true;
    requestAnimationFrame(() => { placing = false; place(); });
  };

  const listeners = [['mouseup', onMouseUp], ['mousedown', onMouseDown], ['keydown', onKeyDown], ['scroll', onMove], ['resize', onMove]];
  for (const [type, listener] of listeners) addEventListener(type, listener, { capture: true, passive: type === 'scroll' });
  function stop() {
    close();
    for (const [type, listener] of listeners) removeEventListener(type, listener, { capture: true });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'PING') sendResponse(true);
    // The keyboard shortcut works on a site that is switched off, but not when the main switch is off.
    if (message?.type === 'CHECK_SELECTION' && enabled && document.hasFocus()) check({ explicit: true });
  });
})();
