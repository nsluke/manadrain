import { initOverlay } from "./overlay";
import { ensureCardButton, watchPage, pageLoaded, wait } from "./card-buttons";
import { parseCardUrl, realCardName } from "../shared/scrape";
import { storageGet, storageRemove } from "../shared/browser-api";

const SOURCE = "manapool.com";

/** A card in a browse grid, a search result, or a "more printings" carousel. */
const TILE = 'li[data-browse-item-key^="card:"], li[data-card-id], article';
const CARD_IMAGE = 'img[src*="images.manapool.com/products/mtg/cards/"]';

/**
 * Mana Pool layers a click-through link (z-30) and a foil sheen (z-50) over
 * each card image, inside a wrapper that forms its own stacking context. The
 * button has to sit above both, and being inside that wrapper it cannot
 * escape over the site's header.
 */
const BUTTON_LAYER = 60;

/**
 * The element a card's button is positioned against: the closest wrapper
 * around the image that is already positioned, so nothing on Mana Pool's side
 * has to be restyled to host the button.
 */
function imageFrame(img: HTMLElement, boundary: Element | null): HTMLElement | null {
  let el = img.parentElement;
  for (let depth = 0; el && el !== boundary && depth < 5; depth++, el = el.parentElement) {
    const position = window.getComputedStyle(el).position;
    if (position && position !== "static") return el;
  }
  return img.parentElement;
}

function isThumbnail(img: HTMLImageElement): boolean {
  return (img.getAttribute("src") || "").includes("/cards/small/");
}

/** Image alt text reads "Card Name - Set Name - Finish". */
function nameFromAlt(alt: string | null | undefined): string {
  return alt ? alt.split(" - ")[0].trim() : "";
}

// -- Browse grids, search results, carousels --

function processTiles() {
  const seen = new Set<Element>();
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="/card/"]')) {
    const tile = link.closest(TILE);
    if (!tile || seen.has(tile)) continue;
    seen.add(tile);

    const parsed = parseCardUrl(link.getAttribute("href") || "");
    const img = tile.querySelector<HTMLImageElement>(CARD_IMAGE);
    if (!parsed || !img) continue;
    const frame = imageFrame(img, tile);
    if (!frame) continue;

    const title =
      tile.querySelector("h3")?.textContent?.trim() ||
      nameFromAlt(img.getAttribute("alt")) ||
      parsed.name;
    const name = realCardName(title, parsed.name);

    ensureCardButton(frame, { name, set: parsed.set, collectorNumber: parsed.collectorNumber }, SOURCE, {
      zIndex: BUTTON_LAYER,
      // The image is covered by the tile's own link, so key the reveal to the tile.
      hoverScope: tile as HTMLElement,
    });
  }
}

// -- Card detail page --

function pageCardName(fallback: string): string {
  const heading = document.querySelector("h1")?.textContent?.trim();
  if (heading) return heading;

  // "Sol Ring (C21 #263) from $1.37 – MTG Card Prices | Mana Pool"
  const title = document.title.split(/ \(| - | – | \| /)[0]?.trim();
  if (title) return title;

  return fallback;
}

function processCardPage() {
  const parsed = parseCardUrl(window.location.pathname);
  if (!parsed) return;
  const card = {
    name: realCardName(pageCardName(parsed.name), parsed.name),
    set: parsed.set,
    collectorNumber: parsed.collectorNumber,
  };

  for (const img of document.querySelectorAll<HTMLImageElement>(CARD_IMAGE)) {
    // Tiles on this page are *other* cards (more printings, similar cards) and
    // get their own identity in processTiles(). Treating every image on the
    // page as this card put its name on all fifty of them.
    if (img.closest(TILE) || isThumbnail(img)) continue;
    const frame = imageFrame(img, null);
    if (frame) ensureCardButton(frame, card, SOURCE, { alwaysVisible: true, zIndex: BUTTON_LAYER });
  }
}

function processPage() {
  if (/^\/card\/[^/]+\/[^/]+/.test(window.location.pathname)) processCardPage();
  processTiles();
}

// -- Auto-paste mass entry on /add-deck page --

function tryPasteMassEntry() {
  if (!window.location.pathname.startsWith("/add-deck")) return;

  storageGet(["massEntryText", "massEntryAt"]).then((data) => {
    // Storage is untyped, so narrow before using the values — reading
    // `massEntryAt` as a number without checking made this a build error.
    const text = typeof data.massEntryText === "string" ? data.massEntryText : "";
    const at = typeof data.massEntryAt === "number" ? data.massEntryAt : 0;
    if (!text) return;
    // Only auto-paste if stored within the last 10 seconds
    if (Date.now() - at > 10000) return;

    const textarea = document.querySelector<HTMLTextAreaElement>("textarea");
    if (!textarea) return;

    // Set the value and dispatch input event so SvelteKit picks up the change
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype, "value"
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(textarea, text);
    } else {
      textarea.value = text;
    }
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    // Clear the stored text so it doesn't paste again on refresh
    storageRemove(["massEntryText", "massEntryAt"]);
  });
}

initOverlay();
tryPasteMassEntry();

let massEntryPasted = false;

function scan() {
  processPage();
  if (!massEntryPasted && window.location.pathname.startsWith("/add-deck")) {
    if (document.querySelector("textarea")) {
      massEntryPasted = true;
      tryPasteMassEntry();
    }
  }
}

// Mana Pool is a SvelteKit app; wait for it to take over its server-rendered
// markup before adding anything to it.
watchPage(scan, { ready: pageLoaded().then(() => wait(300)) });
