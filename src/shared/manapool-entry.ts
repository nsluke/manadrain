import { CardEntry, MassEntryLink, formatMassEntry } from "./types";

/**
 * Mana Pool mass entry.
 *
 * The page at /add-deck keeps its list in the address bar: `?deck=` holds the
 * text of the list as unpadded base64url-encoded UTF-8, which is how the site
 * builds its own shareable links. Opening that URL therefore opens Mass Entry
 * with the list already loaded — no clipboard, and nothing to paste.
 */

export const MANAPOOL_MASS_ENTRY_URL = "https://manapool.com/add-deck";

/**
 * Longest link we will build. Mana Pool answered an 18,000-character URL and
 * refused a 36,000-character one (HTTP 414), so stay comfortably under the
 * size known to work. That is room for roughly 400 cards.
 */
export const MAX_MANAPOOL_URL_LENGTH = 16_000;

/** Unpadded base64url of a string's UTF-8 bytes. */
export function encodeDeckParam(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  // In chunks: spreading a long list into one call can exceed the argument limit.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A link that opens Mass Entry with these cards in it. `prefilled` is false
 * when there are no cards, or too many to fit in a link; the caller then has
 * to get the list there another way.
 */
export function manapoolMassEntryLink(cards: CardEntry[]): MassEntryLink {
  const empty: MassEntryLink = { url: MANAPOOL_MASS_ENTRY_URL, prefilled: false };
  if (cards.length === 0) return empty;
  const url = `${MANAPOOL_MASS_ENTRY_URL}?deck=${encodeDeckParam(formatMassEntry(cards))}`;
  return url.length <= MAX_MANAPOOL_URL_LENGTH ? { url, prefilled: true } : empty;
}

/** Whether a URL is a Mass Entry link of the exact shape built above. */
export function isManapoolMassEntryUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  if (url === MANAPOOL_MASS_ENTRY_URL) return true;
  const prefix = `${MANAPOOL_MASS_ENTRY_URL}?deck=`;
  return url.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(url.slice(prefix.length));
}
