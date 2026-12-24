# UK Visa Sponsor Checker

A Chrome extension that tells you whether a UK employer can sponsor a visa. Highlight a company name on any job board and a small card shows whether it is on the Home Office [Register of Licensed Sponsors](https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers), for which visa routes, and how closely the name matches.

Lookups run entirely in the browser, work offline, and use no third-party libraries.

<img src="docs/card.png" width="720" alt="The word Google highlighted on a job page. A card below it reads: Licensed sponsor, name match 97%, Google (UK) Limited, London, with the Skilled Worker and Global Business Mobility visa routes.">

*A real lookup on an example page.*

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `extension/` folder.

It works straight away in tabs that are already open, with no need to refresh them.

Chrome warns that the extension can read data on all websites. It needs this to see the text you highlight on any job board or careers page. That text is never sent anywhere.

## Use

- **Highlight a company name** (up to 80 characters) to see the card. Press Esc or click elsewhere to close it.
- **Turn it on or off** with the switch at the top of the toolbar popup. While it is off, nothing appears on any page and the toolbar icon shows OFF. You can still search in the popup.
- **Press Alt+S** (Option+S on a Mac) to check highlighted text on a single site where you turned automatic checks off. Change the shortcut at `chrome://extensions/shortcuts`.
- **Click Search the web** on a result to look the company up on Google in a new tab, since the register does not list websites.
- **Click the toolbar icon** to type a name, switch automatic checks on or off for the current site, or update the register.

| Result | Meaning |
|---|---|
| Licensed sponsor | A sponsor has this name, ignoring Ltd/PLC/UK, punctuation and spacing |
| Possible match | Sponsors whose name starts with this text, or is spelled almost the same. Check the legal entity |
| Too broad | More than 50 sponsors share this word, such as "London" |
| Not found | Nothing under this name. The employer may be listed under a parent or legal name |

The percentage says how closely the names agree. It is not the chance that a job comes with sponsorship. Being licensed also does not mean a particular role will be sponsored.

## Where the data comes from

UK Visas and Immigration publishes the register as a CSV on GOV.UK, and updates it most working days. A snapshot ships with the extension. After that the extension updates itself:

1. Once a day it asks the GOV.UK content API for the current CSV address, which changes with every release.
2. If there is a new release, it downloads the file (about 11 MB), rebuilds the index and stores it in IndexedDB.
3. It rejects a file that has different columns, malformed rows, fewer than 100,000 rows, a drop of more than 20%, or an address outside GOV.UK. The current data stays in use, and the popup shows the reason.

These are the only network requests the extension makes by itself. **Search the web** opens Google with the sponsor's registered name and town, only when you click it.

## How matching works

Names are normalized the same way when the index is built and when you search: lowercase, no punctuation or accents, abbreviations expanded (`Ltd` → `limited`), legal suffixes dropped, and trading names (`X Ltd T/A Y`) indexed separately. Then, stopping at the first pass that finds something:

1. **Same name**: binary search on the name without spaces, so `J.P. Morgan`, `JP Morgan` and `JPMorgan` are one key.
2. **Starts with the same words**: whole words only, scored by how distinctive those words are across the register. "Monzo" says far more than "bank".
3. **Near-identical spelling**: Jaro-Winkler similarity, compared only with names that share the first letter.

A name shared by many sponsors scores lower, and a one-word trading name is never treated as confirmed. The scoring weights are hand-chosen, not fitted probabilities.

### Why not embeddings or an LLM?

This is a yes-or-no compliance fact in a structured file. Similar meaning is the wrong test: two unrelated firms called "Bright Care Services" and "Sunrise Care Services" are close in meaning and must not match. Fixed rules answer in milliseconds, cost nothing, work offline, cannot invent a sponsor, and can be explained when they are wrong.

### Accuracy

`npm run eval` hides 2,000 real sponsors one at a time and looks up their exact names. On the 22 December 2026 register, 36 (1.8%) still came back as licensed, mostly what looks like the same business listed twice ("Fevertree Ltd" and "FEVERTREE LIMITED"), and otherwise a different firm with the same name. 95% of lookups took under 10 ms.

### Known limits

- **Brands and parent companies.** DeepMind is not found, because the register lists legal entities. A few short forms are mapped by hand in `normalize.js`.
- **Shared names.** "Wise" matches an entity called WISE, which may not be the one you mean. The card shows the town and lists similar names so you can tell.
- **Recruiters.** Checking an agency says nothing about the employer it is hiring for.

## Development

Needs Node 20 or later. There is nothing to install.

```bash
npm test             # unit tests, on a small sample of real rows
npm run eval         # accuracy and speed, on the full register
npm run update-data  # refresh the snapshot that ships with the extension
```

```
extension/
  background.js        service worker: lookups and daily updates
  content.js           highlight detection and the card
  result-view.js       result layout shared by the card and the popup
  popup.html|css|js    manual search, on/off switches, register status
  lib/normalize.js     name normalization (bump RULES_VERSION when it changes)
  lib/build-index.js   CSV to index, with the safety checks
  lib/search.js        matching and scoring
  lib/register-source.js, updater.js, store.js   finding, fetching and saving releases
  data/                bundled snapshot
scripts/               snapshot, sample and eval scripts
tests/                 unit tests and fixtures
```

## Data licence

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). This is an unofficial project. It is not affiliated with or endorsed by the Home Office.
