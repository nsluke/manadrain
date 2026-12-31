/**
 * Pure helpers for reading a card's identity out of page markup and URLs.
 * No DOM or extension APIs, so they can be tested on their own.
 */

/**
 * Collector numbers arrive percent-encoded in card URLs ("1494%E2%98%85").
 * A stray "%" must not throw and abort a whole page scan.
 */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Parse `/card/{set}/{collector number}/{slug}` out of a Scryfall or Mana Pool URL. */
export function parseCardUrl(url: string): { set: string; collectorNumber: string; name: string } | null {
  // Collector numbers can include letters, ★, and other suffixes (e.g. "260★" for etched foils).
  const match = url.match(/\/card\/([a-z0-9]+)\/([^/?#]+)\/([^/?#]+)/i);
  if (!match) return null;
  return {
    set: match[1].toLowerCase(),
    collectorNumber: safeDecode(match[2]),
    name: safeDecode(match[3]).replace(/-/g, " "),
  };
}

/**
 * Scryfall labels every card image "Name (Set Name #123)". Unlike the text
 * column, that label is always the English Oracle name: on a Japanese printing
 * the text column reads "太陽の指輪", which no price lookup or store search
 * will match.
 */
export function nameFromImageLabel(label: string | null | undefined): string {
  if (!label) return "";
  const trimmed = label.trim();
  // Greedy on purpose: card names may contain parentheses, set names do not.
  const match = trimmed.match(/^(.*) \([^#]*#[^)]*\)$/);
  return (match ? match[1] : trimmed).trim();
}

/** Lowercase letters and digits only, with accents folded: "Lim-Dûl's Vault" → "limdulsvault". */
export function foldName(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Mana Pool titles a card printed under another name as "Printed Name (Real
 * Name)" — "Vivi's Thunder Magic (Lightning Bolt)" — while its URL slug names
 * the real card. Nothing downstream can price or find the printed name, so
 * take the name in parentheses when, and only when, it is what the slug says;
 * a card whose own name has parentheses is left alone.
 */
export function realCardName(title: string, slugName: string): string {
  const trimmed = title.trim();
  const match = trimmed.match(/^.*\(([^()]+)\)$/);
  if (match && foldName(match[1]) === foldName(slugName)) return match[1].trim();
  return trimmed;
}
