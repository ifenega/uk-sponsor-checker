// Draws a lookup result. Used by the highlight card and the popup, so both look the same.
// A classic script because content scripts cannot be modules.
// Everything is inserted as text, never HTML: names come from web pages and a public file.

globalThis.SponsorResultView = (() => {
  const MAX_LISTED = 3;
  const MAX_ROUTES = 3;

  const CSS = `
    .sc {
      --bg-surface: #E3F3F9; --bg-accent-soft: #B0D0EC;
      --text-primary: #02040D; --text-muted: #646465;
      --status-dark: #1B4153; --status-teal: #2F7280; --status-bright: #52B2CB;
      font: 400 13px/1.45 system-ui, -apple-system, Inter, sans-serif;
      color: var(--text-primary); text-align: left; letter-spacing: normal;
    }
    .sc *, .sc *::before { box-sizing: border-box; }
    .sc-head { display: flex; align-items: center; gap: 8px; }
    .sc-badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px;
      border: 1px solid var(--bg-accent-soft); font-size: 12px; font-weight: 600; white-space: nowrap;
    }
    .sc-badge::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .sc-licensed { color: var(--status-dark); border-color: var(--status-bright); }
    .sc-licensed::before { background: var(--status-bright); }
    .sc-possible { color: var(--status-teal); border-color: var(--status-teal); }
    .sc-none { color: var(--text-muted); }
    .sc-score { margin-left: auto; font-size: 12px; font-weight: 600; color: var(--status-dark); white-space: nowrap; }
    .sc-muted { margin: 0; color: var(--text-muted); font-size: 12px; }
    .sc-head + * { margin-top: 10px; }
    .sc-list { list-style: none; margin: 10px 0 0; padding: 0; }
    .sc-item + .sc-item { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--bg-accent-soft); }
    .sc-row { display: flex; align-items: baseline; gap: 10px; }
    .sc-name { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    .sc-details { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
    .sc-search { flex: none; margin-left: auto; color: var(--status-teal); font-size: 12px; text-decoration: none; border-radius: 4px; }
    .sc-search:hover { text-decoration: underline; }
    .sc-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    .sc-tag {
      padding: 1px 8px; border-radius: 999px; border: 1px solid var(--bg-accent-soft);
      font-size: 11px; line-height: 1.6; color: var(--status-dark);
    }
    .sc-tag-skilled { background: var(--status-teal); border-color: var(--status-teal); color: #fff; font-weight: 600; }
    .sc-flag {
      margin: 6px 0 0; padding: 5px 9px; border-radius: 8px; background: var(--bg-accent-soft);
      font-size: 12px; font-weight: 600; color: var(--status-dark);
    }
    .sc-more { margin-top: 10px; font-size: 12px; color: var(--text-muted); }
    .sc-more summary { cursor: pointer; border-radius: 6px; }
    .sc-more summary:hover { background: var(--bg-accent-soft); color: var(--status-dark); }
    .sc-more ul { margin: 6px 0 0; padding: 0 0 0 16px; }
    .sc :focus-visible { outline: 2px solid var(--status-teal); outline-offset: 2px; }
  `;

  const BADGES = {
    LICENSED: ['Licensed sponsor', 'sc-licensed'],
    POSSIBLE: ['Possible match', 'sc-possible'],
    TOO_BROAD: ['Too broad', 'sc-none'],
    NOT_FOUND: ['Not found', 'sc-none'],
    INVALID: ['No name found', 'sc-none'],
  };

  /** Create an element. Strings become text nodes. Empty children are skipped. */
  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children.filter(Boolean));
    return node;
  }

  const plural = (count, word) => `${count.toLocaleString('en-GB')} ${word}${count === 1 ? '' : 's'}`;

  function renderRoutes({ routes }) {
    const tags = routes.slice(0, MAX_ROUTES).map((route) =>
      el('span', route === 'Skilled Worker' ? 'sc-tag sc-tag-skilled' : 'sc-tag', route),
    );
    const hidden = routes.length - tags.length;
    return el('div', 'sc-tags', ...tags, hidden > 0 && el('span', 'sc-tag', `+${hidden} more`));
  }

  /** The register has no websites, so offer a search. Nothing is sent until it is clicked. */
  function searchLink({ name, tradingName, town }) {
    const link = el('a', 'sc-search', 'Search the web ↗');
    const terms = [tradingName, name, town].filter(Boolean).join(' ');
    link.href = `https://www.google.com/search?${new URLSearchParams({ q: terms })}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer'; // do not tell Google which job page this came from
    link.setAttribute('aria-label', `Search the web for ${name} (opens in a new tab)`);
    return link;
  }

  function renderMatch(match, showScore) {
    const details = [match.town, match.tradingName && `trading as ${match.tradingName}`].filter(Boolean).join(' · ');
    return el(
      'li',
      'sc-item',
      el('div', 'sc-row', el('span', 'sc-name', match.name), showScore && el('span', 'sc-score', `${match.confidence}%`)),
      el('div', 'sc-details', details && el('p', 'sc-muted', details), searchLink(match)),
      renderRoutes(match),
      !match.skilledWorker && el('p', 'sc-flag', 'Licensed, but not for Skilled Worker'),
      match.bRated && el('p', 'sc-flag', 'B rating: cannot issue new certificates of sponsorship'),
    );
  }

  function renderRelated({ related, relatedTotal }) {
    if (!relatedTotal) return null;
    const hidden = relatedTotal - related.length;
    return el(
      'details',
      'sc-more',
      el('summary', '', `${plural(relatedTotal, 'other sponsor')} with a similar name`),
      el(
        'ul',
        '',
        ...related.map(({ name, town }) => el('li', '', [name, town].filter(Boolean).join(', '))),
        hidden > 0 && el('li', '', `and ${hidden.toLocaleString('en-GB')} more`),
      ),
    );
  }

  function renderBody(result) {
    const { status, matches, total } = result;
    if (status === 'INVALID') return [el('p', 'sc-muted', 'This text does not contain a company name.')];
    if (status === 'TOO_BROAD') {
      return [el('p', 'sc-muted', `${plural(total, 'sponsor')} share this name. Try the full company name.`)];
    }
    if (status === 'NOT_FOUND') {
      return [
        el(
          'p',
          'sc-muted',
          'Not on the register under this name. The employer may be listed under a parent or legal name, or this may be a recruitment agency.',
        ),
      ];
    }
    const listed = matches.slice(0, MAX_LISTED);
    const unlisted = total - listed.length;
    return [
      status === 'POSSIBLE' && el('p', 'sc-muted', 'Verify the legal entity before you rely on this.'),
      el('ul', 'sc-list', ...listed.map((match) => renderMatch(match, total > 1))),
      unlisted > 0 && el('p', 'sc-more', `+${unlisted.toLocaleString('en-GB')} more. Use the full name to narrow it down.`),
      renderRelated(result),
    ];
  }

  /** @param headExtra optional element placed at the end of the header row */
  function render(result, headExtra) {
    const [label, className] = BADGES[result.status];
    let score = null;
    if (result.confidence !== null) {
      score = el('span', 'sc-score', `Name match ${result.confidence}%`);
      score.title = 'How closely the names agree. Not the chance that this job is sponsored.';
    }
    return el('div', 'sc', el('div', 'sc-head', el('span', `sc-badge ${className}`, label), score, headExtra), ...renderBody(result).filter(Boolean));
  }

  return { CSS, el, render };
})();
