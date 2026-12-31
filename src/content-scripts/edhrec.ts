import { initOverlay } from "./overlay";
import { ensureCardButton, watchPage, pageLoaded, wait } from "./card-buttons";
import { foldName } from "../shared/scrape";

const SOURCE = "edhrec.com";

/** EDHREC's own card art host. Set symbols live here too, under /sets/. */
const CARD_IMAGE = 'img[src*="card-images.edhrec.com/"]';

/**
 * Each face is its own stacking context, in which EDHREC lays a transparent
 * "open this card" control (z-index 3) over the whole image. The button goes
 * just above that, and cannot rise past the face it lives in.
 */
const BUTTON_LAYER = 5;

/**
 * A whole card, as opposed to a set symbol (`/sets/…`) or the cropped artwork
 * EDHREC uses for page headers (`/art/front/…`), which is not something to
 * hang an "add this card" button on.
 */
function isCardFace(img: HTMLImageElement): boolean {
  const match = (img.getAttribute("src") || "").match(/\/([a-z_]+)\/(?:front|back)\//);
  return match != null && !match[1].startsWith("art");
}

function slugOf(href: string): string | null {
  const match = href.match(/^\/cards\/([^/?#]+)/);
  return match ? match[1] : null;
}

/**
 * The card a tile shows.
 *
 * EDHREC renders each face as an image plus a visually hidden caption, and the
 * tile as a whole carries the full name ("Delver of Secrets // Insectile
 * Aberration") in a control beside the faces. Class names are CSS-module
 * hashes that change with every deploy, but the part after the underscore
 * (`…_name`) is the authored name and stays put.
 */
function tileName(face: HTMLElement): string {
  const tile = face.closest("[data-cardfaces-variant]");
  if (tile) {
    for (const el of tile.querySelectorAll<HTMLElement>('button[class*="_name"], a[class*="_name"]')) {
      const text = el.textContent?.trim();
      if (text) return text;
    }
  }
  const caption = face.querySelector("span")?.textContent?.trim();
  if (caption) return caption;
  return face.querySelector("img")?.getAttribute("alt")?.trim() || "";
}

/** Card images, in the default and image-only views. */
function processTiles() {
  for (const img of document.querySelectorAll<HTMLImageElement>(CARD_IMAGE)) {
    if (!isCardFace(img)) continue;
    const face = img.parentElement;
    if (!face) continue;
    const name = tileName(face);
    if (name.length < 2) continue;
    ensureCardButton(face, { name }, SOURCE, { zIndex: BUTTON_LAYER });
  }
}

/**
 * Card names in the text and table views, which have no images.
 *
 * A link only counts when its text is the card the URL points at. Matching on
 * the URL alone also caught "As Card", "View details" and every other control
 * that happens to link to a card page, and reading the name back out of the
 * slug lost its punctuation ("atraxa praetors voice").
 */
function processTextLinks() {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="/cards/"]')) {
    if (link.querySelector("img")) continue;
    if (link.closest("nav, header, footer, [data-cardfaces-variant]")) continue;

    const slug = slugOf(link.getAttribute("href") || "");
    const name = link.textContent?.trim() || "";
    if (!slug || name.length < 2 || name.length > 150) continue;

    const text = foldName(name);
    const target = foldName(slug);
    // A double-faced card's page is named for its front face only.
    if (text !== target && !text.startsWith(target)) continue;

    // A list row or table cell that holds just this card: put the button at
    // its end, where it costs no space. Appending it after the link instead
    // pushed it onto a line of its own and doubled the height of every row.
    const row = link.closest<HTMLElement>("li, td");
    if (row && row.querySelectorAll('a[href^="/cards/"]').length === 1) {
      ensureCardButton(row, { name }, SOURCE, {
        variant: "row",
        hoverScope: row.closest<HTMLElement>("tr") ?? undefined,
      });
    } else {
      // Several cards mentioned in one paragraph of an article.
      ensureCardButton(link, { name }, SOURCE, { variant: "inline" });
    }
  }
}

function processCards() {
  processTiles();
  processTextLinks();
}

/**
 * EDHREC is a Next.js app that hydrates the whole document. Next adds its
 * `<next-route-announcer>` element from an effect, i.e. only once the first
 * hydration pass has committed, which makes it a dependable "React now owns
 * this page" signal. Inserting buttons any earlier is a hydration mismatch:
 * React logs error #418, discards the server-rendered page and renders it
 * again from scratch — taking this extension's panel with it.
 */
function hydrated(): Promise<void> {
  const present = () => document.querySelector("next-route-announcer") != null;
  const announced = new Promise<void>((resolve) => {
    if (present()) return resolve();
    const observer = new MutationObserver(() => {
      if (!present()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
  // If EDHREC ever drops the announcer, still start once the page has loaded.
  const fallback = pageLoaded().then(() => wait(4000));
  // Let late-streaming sections finish hydrating too.
  return Promise.race([announced, fallback]).then(() => wait(400));
}

initOverlay();
watchPage(processCards, { ready: hydrated() });
