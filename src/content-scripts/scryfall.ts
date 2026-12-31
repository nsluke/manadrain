import { initOverlay } from "./overlay";
import { ensureCardButton, watchPage } from "./card-buttons";
import { parseCardUrl, nameFromImageLabel } from "../shared/scrape";

const SOURCE = "scryfall.com";

/**
 * Scryfall stacks a grid tile's card faces at z-index 5 inside the tile's
 * link, so a button in that link has to sit above them to be clickable.
 */
const GRID_BUTTON_LAYER = 10;

/** Scryfall's lists of other printings: small previews, not the card itself. */
const PRINT_LISTS = ".card-profile-prints, .prints, .reprint-list, .print-langs";

function imageName(scope: ParentNode): string {
  const img = scope.querySelector<HTMLImageElement>("img");
  return nameFromImageLabel(img?.getAttribute("alt") || img?.getAttribute("title"));
}

/** Card name from the text column, joining the faces of a double-faced card. */
function textColumnName(scope: ParentNode): string {
  return Array.from(scope.querySelectorAll(".card-text-card-name"))
    .map((el) => el.textContent?.trim())
    .filter(Boolean)
    .join(" // ");
}

function titleName(): string {
  // "Card Name · Set Name (SET) #123 · Scryfall ..."
  return document.title.split(" · ")[0]?.trim() ?? "";
}

/** The image containers of one card: each face of a double-faced card, or the single image. */
function faceContainers(scope: ParentNode): HTMLElement[] {
  const faces = scope.querySelectorAll<HTMLElement>(".card-image-front, .card-image-back");
  // .card-image wraps the faces, so only fall back to it when there are none.
  const containers = faces.length > 0 ? faces : scope.querySelectorAll<HTMLElement>(".card-image");
  return Array.from(containers).filter((el) => !el.closest(PRINT_LISTS));
}

// -- Card detail page --

function processCardPage() {
  const parsed = parseCardUrl(window.location.pathname);
  if (!parsed) return;

  const containers = faceContainers(document);
  const name =
    (containers[0] && imageName(containers[0])) || textColumnName(document) || titleName() || parsed.name;
  const card = { name, set: parsed.set, collectorNumber: parsed.collectorNumber };

  for (const container of containers) {
    ensureCardButton(container, card, SOURCE, { alwaysVisible: true });
  }

  // No card image at all (a text-only layout): put the button beside the title.
  if (containers.length === 0) {
    const title = document.querySelector<HTMLElement>("h1");
    if (title) ensureCardButton(title, card, SOURCE, { variant: "inline" });
  }
}

// -- Search results, set pages, and every other grid of cards --

function processGrid() {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="/card/"]')) {
    const img = link.querySelector("img");
    if (!img) continue;
    const parsed = parseCardUrl(link.getAttribute("href") || "");
    if (!parsed) continue;

    const name =
      nameFromImageLabel(img.getAttribute("alt") || img.getAttribute("title")) ||
      link.querySelector(".card-grid-item-invisible-label")?.textContent?.trim() ||
      parsed.name;

    ensureCardButton(link, { name, set: parsed.set, collectorNumber: parsed.collectorNumber }, SOURCE, {
      zIndex: GRID_BUTTON_LAYER,
    });
  }
}

/**
 * "Full" search results render a complete card profile per result. Each one
 * marks its own printing as `.current` in its list of prints.
 */
function processProfiles() {
  for (const profile of document.querySelectorAll<HTMLElement>(".card-profile")) {
    const link = profile.querySelector<HTMLAnchorElement>(
      'a.current[href*="/card/"], .current a[href*="/card/"]',
    );
    const parsed = link ? parseCardUrl(link.getAttribute("href") || "") : null;
    if (!parsed) continue;

    const containers = faceContainers(profile);
    const name = (containers[0] && imageName(containers[0])) || textColumnName(profile) || parsed.name;
    for (const container of containers) {
      ensureCardButton(container, { name, set: parsed.set, collectorNumber: parsed.collectorNumber }, SOURCE);
    }
  }
}

function processPage() {
  if (/^\/card\//.test(window.location.pathname)) {
    processCardPage();
  } else {
    processGrid();
    processProfiles();
  }
}

initOverlay();
watchPage(processPage);
