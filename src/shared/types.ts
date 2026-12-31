export interface CardEntry {
  id: string;
  name: string;
  set?: string;
  collectorNumber?: string;
  quantity: number;
  addedFrom: string;
  addedAt: number;
  foil?: boolean;
  foilOnly?: boolean;
  manaPoolPrice?: number | null;
  manaPoolAvailable?: boolean | null;
  /** Set when the stored price no longer matches the card's options (e.g. foil was toggled). */
  priceStale?: boolean;
  /** When the stored price was last fetched, so failed lookups can be retried. */
  pricedAt?: number;
  /** Direct Scryfall CDN URL of the card's front face, resolved alongside the price. */
  imageUrl?: string;
}

export interface StorageData {
  cards: CardEntry[];
  overlayExpanded: boolean;
}

/** A link to a store's mass-entry page. */
export interface MassEntryLink {
  url: string;
  /**
   * True when the list travels in the URL and the page opens already filled
   * in. False when it could not (no cards, or too many for a URL), in which
   * case the caller must get the list there another way.
   */
  prefilled: boolean;
}

export type MessageType =
  | { type: "ADD_CARD"; card: Omit<CardEntry, "id" | "quantity" | "addedAt"> }
  | { type: "REMOVE_CARD"; id: string }
  | { type: "UPDATE_QUANTITY"; id: string; quantity: number }
  | { type: "ADJUST_QUANTITY"; id: string; delta: number }
  | { type: "TOGGLE_FOIL"; id: string }
  | { type: "GET_CARDS" }
  | { type: "CLEAR_CARDS" }
  | { type: "CARDS_UPDATED"; cards: CardEntry[] }
  | { type: "SET_OVERLAY_EXPANDED"; expanded: boolean }
  | { type: "REFRESH_PRICES" }
  | { type: "OPEN_TAB"; url: string };

export function makeCardId(name: string, set?: string, collectorNumber?: string): string {
  const parts = [name.toLowerCase().trim()];
  if (set) parts.push(set.toLowerCase());
  if (collectorNumber) parts.push(collectorNumber);
  return parts.join("__");
}

/**
 * The "SET #123 · site" line under a card name. Cards added by name alone
 * (EDHREC, text lists) have no printing, and joining the parts unconditionally
 * left those rows starting with a stray "· ".
 */
export function describePrinting(card: Pick<CardEntry, "set" | "collectorNumber" | "addedFrom">): string {
  const printing = [card.set ? card.set.toUpperCase() : "", card.collectorNumber ? `#${card.collectorNumber}` : ""]
    .filter(Boolean)
    .join(" ");
  return [printing, card.addedFrom].filter(Boolean).join(" · ");
}

/**
 * TCGPlayer's Mass Entry box matches on `<quantity> <card name>` and treats a
 * bracketed token as a full set *name*. Feeding it Mana Pool's syntax
 * (`1 Sol Ring [C21] 263 *F*`) makes every line fail to match, so the "Buy on
 * TCGPlayer" button silently produced an empty cart.
 */
export function formatTcgPlayerEntry(cards: CardEntry[]): string {
  return cards.map((c) => `${c.quantity} ${c.name}`).join("\n");
}

/** Mana Pool mass-entry syntax: `1 Name [SET] 123 *F*`. */
export function formatMassEntry(cards: CardEntry[]): string {
  return cards
    .map((c) => {
      let line = `${c.quantity} ${c.name}`;
      if (c.set) line += ` [${c.set.toUpperCase()}]`;
      if (c.collectorNumber) {
        // Strip special suffixes (★, etc.) that mass entry parsers can't handle
        const cleanNumber = c.collectorNumber.replace(/[^\da-zA-Z]/g, "");
        line += ` ${cleanNumber}`;
      }
      if (c.foil) line += ` *F*`;
      return line;
    })
    .join("\n");
}
