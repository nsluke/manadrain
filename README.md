# ManaDrain

A Chrome and Firefox extension that lets Magic: The Gathering players collect cards from popular MTG websites into one shopping list, priced live, and send it to TCGplayer or [Mana Pool](https://manapool.com) in a click.

## Supported Sites

- **Scryfall** (scryfall.com) — Card pages, search results (image and full views) and set pages
- **EDHREC** (edhrec.com) — Card tiles, plus the text and table views
- **BotBox** (botbox.dev) — Pack simulator pulls
- **Mana Pool** (manapool.com) — Browse and search results, card pages and "more printings" carousels

## Features

- **Toggle buttons** on cards across all supported sites — hover a card to show its button, click to add, click again to remove. Cards already in your list keep a ✓.
- **Floating panel** on every supported site with your list, quantity controls, and a running price total
- **Buy on TCGPlayer** — opens TCGplayer Mass Entry with your list already filled in (and copies it to the clipboard as a fallback for very long lists)
- **Open Mana Pool** — opens Mana Pool's Mass Entry with your list already loaded, printings and foils included; **Copy for Mana Pool** puts the same list on the clipboard
- **Live pricing** from the Mana Pool API with Scryfall fallback, including foil and etched variants
- **Foil support** — toggle foil per card, auto-detected for foil-only printings
- **Sorting** — by recently added, alphabetical, or price
- **Card links** — click any card name to find it on TCGplayer
- **Card previews** — hover a row in the panel to see the card
- **Exports** — CSV, Forge, MTGO, XMage, Arena, plain text, and a print-and-play sheet
- **Persistent storage** via `storage.local` across sessions
- **MTG-themed UI** — gold and mahogany, shared by the panel, the popup and the print page

## Screenshots

| Scryfall | EDHREC |
|----------|--------|
| ![Scryfall](screenshots/scryfall.png) | ![EDHREC](screenshots/edhrec.png) |

| BotBox | Menu |
|--------|------|
| ![BotBox](screenshots/botbox.png) | ![Menu](screenshots/menu.png) |

## Installation

### From Release (recommended)

1. Download `manadrain-chrome.zip` (or `manadrain-firefox.zip`) from the [latest release](https://github.com/nsluke/manadrain/releases/latest)
2. Unzip it to a folder on your computer
3. Open Chrome and go to `chrome://extensions/`
4. Enable **Developer mode** (toggle in top-right)
5. Click **Load unpacked** and select the unzipped folder
6. Visit any supported site and start collecting cards

After updating the extension, reload any supported-site tabs that were already
open. (A tab still running the previous version will tell you so.)

### From Source

1. Clone this repository:
   ```bash
   git clone https://github.com/nsluke/manadrain.git
   cd manadrain
   ```
2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
   This writes two unpacked extensions: `dist-chrome/` and `dist-firefox/`.
3. Open Chrome and go to `chrome://extensions/`
4. Enable **Developer mode** (toggle in top-right)
5. Click **Load unpacked** and select the `dist-chrome/` folder

For Firefox, open `about:debugging` → **This Firefox** → **Load Temporary Add-on**
and pick `dist-firefox/manifest.json`. Firefox 128 or newer is required (the
BotBox integration relies on `MAIN`-world content scripts).

## Usage

1. Browse to any supported MTG site
2. Hover over a card to see the **+** button
3. Click to add it to your list (click again to remove)
4. Click the floating gold button (bottom-right) to open your shopping list
5. Toggle foil, adjust quantities, sort your list
6. Click **Buy on TCGPlayer** to open TCGplayer's Mass Entry page with your list
   already entered
7. Or click **Open Mana Pool** to open Mana Pool's Mass Entry with the same list,
   including the set, collector number and foil choice of each card
8. Or use **Export** in the popup for CSV, Forge, MTGO, XMage, Arena, or a
   print-and-play PDF sheet

## Development

```bash
npm run build          # Build both dist-chrome/ and dist-firefox/
npm run build:chrome   # Chrome only
npm run build:firefox  # Firefox only
npm run watch          # Rebuild dist-chrome/ on file changes
npm run typecheck      # Type-check without emitting
npm test               # Unit + DOM tests (fast, no browser)
npm run test:e2e       # End-to-end in real Chrome and Firefox
npm run test:all       # typecheck + unit + e2e
```

### Testing

Three layers:

| Layer | Command | What it covers |
|-------|---------|----------------|
| Unit / DOM | `npm test` | Pure logic plus content scripts against a simulated DOM. Runs the message-passing paths twice — once with Chrome's promise-based `chrome.*`, once with Firefox's promise `browser.*` + callback-style `chrome.*` — so cross-browser API bugs surface without a browser. |
| E2E Chrome | `npm run test:e2e:chrome` | Real Chromium with the extension loaded: buttons on every site, hover styling, storage, badge, panel layout, popup, print page, the TCGplayer hand-off, XSS and permission checks. |
| E2E Firefox | `npm run test:e2e:firefox` | Real Firefox with the extension installed as a temporary add-on: buttons on every site, the full content script → background → storage → panel round trip, and the popup and print pages. |

**Site fixtures.** Every suite runs against `src/test-support/site-fixtures.ts`:
trimmed copies of the markup the four sites actually serve. These sites redesign
without notice, and a redesign is the most likely way for this extension to
break. When one does, capture the new markup into the fixture first and let the
tests show what stopped working.

Both E2E suites are hermetic — every request is served from a local fixture, and
nothing can reach the real network (Chromium runs with hostname resolution
disabled; Firefox sends HTTP to a local proxy and HTTPS to a dead port). Site
pages are served on the real hostnames because the manifest only injects on
those origins.

Firefox notes: extensions need the full `dist-firefox` build packaged as an XPI,
which `test:e2e:firefox` does automatically. Geckodriver will not navigate to
`moz-extension://` URLs, so the harness opens the popup and print pages from
privileged script instead (`openExtensionPage`), which needs geckodriver's
`--allow-system-access`.

After rebuilding, reload the extension in `chrome://extensions/`.

## Architecture

```
src/
  service-worker.ts          # Background: message routing, storage, badge, pricing
  content-scripts/
    overlay.ts               # Shadow DOM floating panel (shared across all sites)
    card-buttons.ts          # The add/remove button and page watcher every site uses
    page.css                 # Button styling, injected by the manifest
    scryfall.ts              # Finds cards on Scryfall
    edhrec.ts                # Finds cards on EDHREC (waits for React to hydrate)
    botbox.ts                # Finds cards on BotBox (ISOLATED world)
    botbox-bridge.ts         # BotBox fallback data bridge (MAIN world)
    manapool.ts              # Finds cards on Mana Pool + mass entry hand-off for long lists
  shared/
    types.ts                 # CardEntry type, ID generation, list formatting
    storage.ts               # storage.local wrapper; serialized mutations
    manapool-api.ts          # Mana Pool + Scryfall pricing pipeline
    tcgplayer.ts             # TCGplayer affiliate links (Mass Entry, search)
    manapool-entry.ts        # Mana Pool Mass Entry links
    scrape.ts                # Pure helpers for reading card names and URLs
    browser-api.ts           # Chrome/Firefox API shim
  popup/
    popup.html/ts/css        # Extension popup UI
  print/
    print.html/ts/css        # Print-and-play sheet
  test-support/
    site-fixtures.ts         # Real-site-shaped markup shared by all test suites
```

## Tech Stack

- TypeScript
- WebExtension Manifest V3 (Chrome, Firefox 128+)
- esbuild
- Vitest
- Vanilla DOM (no frameworks)
