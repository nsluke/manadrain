import { CardEntry, StorageData, makeCardId } from "./types";
import { storageGet, storageSet, storageRemove } from "./browser-api";

const STORAGE_KEY = "manaPoolShoppingList";

function defaultData(): StorageData {
  return { cards: [], overlayExpanded: false };
}

/**
 * Every mutator is a read-modify-write against chrome.storage.local. Two
 * messages arriving close together (two rapid "+" clicks, or a click in one tab
 * while another tab updates a quantity) would otherwise both read the same
 * snapshot and the second write would silently discard the first.
 *
 * Serializing every mutation through a single promise chain makes each
 * read-modify-write atomic with respect to the others.
 */
let writeQueue: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation, operation);
  // Keep the chain alive even if an operation rejects.
  writeQueue = result.catch(() => undefined);
  return result;
}

function isCardEntry(value: unknown): value is CardEntry {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Partial<CardEntry>;
  return typeof c.name === "string" && c.name.length > 0;
}

/**
 * Storage is shared with content scripts that read card data out of untrusted
 * page DOM, and the stored blob survives extension upgrades. Normalize whatever
 * comes back so the rest of the app can rely on the shape.
 */
function normalize(raw: unknown): StorageData {
  if (typeof raw !== "object" || raw === null) return defaultData();
  const data = raw as Partial<StorageData>;
  const cards = Array.isArray(data.cards) ? data.cards.filter(isCardEntry) : [];

  for (const card of cards) {
    const qty = Number(card.quantity);
    card.quantity = Number.isFinite(qty) ? Math.max(1, Math.floor(qty)) : 1;
    if (!card.id) card.id = makeCardId(card.name, card.set, card.collectorNumber);
    if (typeof card.addedFrom !== "string") card.addedFrom = "unknown";
    const addedAt = Number(card.addedAt);
    card.addedAt = Number.isFinite(addedAt) ? addedAt : 0;
    // Only ever set by the pricing pipeline, but it ends up in an <img src>.
    if (typeof card.imageUrl !== "string" || !card.imageUrl.startsWith("https://cards.scryfall.io/")) {
      delete card.imageUrl;
    }
  }

  return { cards, overlayExpanded: data.overlayExpanded === true };
}

export async function loadCards(): Promise<StorageData> {
  try {
    const result = await storageGet(STORAGE_KEY);
    return normalize(result[STORAGE_KEY]);
  } catch (err) {
    console.error("Failed to load cards from storage:", err);
    return defaultData();
  }
}

/**
 * In MV3, background scripts/service workers can be suspended.
 * Debouncing writes is risky. For small data like this shopping list,
 * we should ensure the write is initiated immediately or use a very short timeout.
 */
async function saveCards(data: StorageData): Promise<void> {
  try {
    await storageSet({ [STORAGE_KEY]: data });
  } catch (err) {
    console.error("Failed to save cards to storage:", err);
  }
}

export function addCard(
  card: Omit<CardEntry, "id" | "quantity" | "addedAt">
): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    const id = makeCardId(card.name, card.set, card.collectorNumber);
    const existing = data.cards.find((c) => c.id === id);

    if (existing) {
      existing.quantity += 1;
    } else {
      data.cards.push({
        ...card,
        id,
        quantity: 1,
        addedAt: Date.now(),
      });
    }

    await saveCards(data);
    return data.cards;
  });
}

export function removeCard(id: string): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    data.cards = data.cards.filter((c) => c.id !== id);
    await saveCards(data);
    return data.cards;
  });
}

export function updateQuantity(id: string, quantity: number): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    const card = data.cards.find((c) => c.id === id);
    if (card) {
      const next = Number(quantity);
      if (!Number.isFinite(next) || next <= 0) {
        data.cards = data.cards.filter((c) => c.id !== id);
      } else {
        card.quantity = Math.floor(next);
      }
    }
    await saveCards(data);
    return data.cards;
  });
}

/**
 * Apply a relative change to a card's quantity. Callers render from a snapshot
 * that lags behind storage, so an absolute quantity computed in the UI loses
 * increments when clicks arrive faster than the update broadcast.
 */
export function adjustQuantity(id: string, delta: number): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    const card = data.cards.find((c) => c.id === id);
    if (card) {
      const step = Number(delta);
      const next = card.quantity + (Number.isFinite(step) ? Math.trunc(step) : 0);
      if (next <= 0) {
        data.cards = data.cards.filter((c) => c.id !== id);
      } else {
        card.quantity = next;
      }
    }
    await saveCards(data);
    return data.cards;
  });
}

export function toggleFoil(id: string): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    const card = data.cards.find((c) => c.id === id);
    if (card) {
      // Don't toggle off foil for foil-only cards
      if (card.foilOnly && card.foil) return data.cards;
      card.foil = !card.foil;
      // Mark the price as stale so it re-fetches with the correct foil preference.
      // `undefined` does not survive a structured-clone round trip through
      // chrome.storage, so use an explicit sentinel instead.
      delete card.manaPoolPrice;
      delete card.manaPoolAvailable;
      card.priceStale = true;
    }
    await saveCards(data);
    return data.cards;
  });
}

export function clearCards(): Promise<CardEntry[]> {
  return serialize(async () => {
    // Clear the list without discarding the user's panel-open preference.
    const data = await loadCards();
    data.cards = [];
    await saveCards(data);
    return data.cards;
  });
}

export function setOverlayExpanded(expanded: boolean): Promise<void> {
  return serialize(async () => {
    const data = await loadCards();
    data.overlayExpanded = expanded;
    await saveCards(data);
  });
}

export async function exportData(): Promise<string> {
  const data = await loadCards();
  return JSON.stringify(data.cards, null, 2);
}

export function importData(json: string): Promise<CardEntry[]> {
  return serialize(async () => {
    const parsed: unknown = JSON.parse(json);
    const data = await loadCards();
    data.cards = normalize({ cards: parsed, overlayExpanded: data.overlayExpanded }).cards;
    await saveCards(data);
    return data.cards;
  });
}

export function updateCardPrices(
  updates: { id: string; price: number | null; available: boolean; foilOnly?: boolean; imageUrl?: string }[]
): Promise<CardEntry[]> {
  return serialize(async () => {
    const data = await loadCards();
    for (const update of updates) {
      const card = data.cards.find((c) => c.id === update.id);
      if (card) {
        card.manaPoolPrice = update.price;
        card.manaPoolAvailable = update.available;
        card.pricedAt = Date.now();
        delete card.priceStale;
        if (update.imageUrl) card.imageUrl = update.imageUrl;
        if (update.foilOnly != null) {
          card.foilOnly = update.foilOnly;
          if (update.foilOnly && !card.foil) {
            // Switching the card to foil invalidates the non-foil price we just
            // stored, so mark it stale rather than displaying the wrong finish.
            card.foil = true;
            card.priceStale = true;
          }
        }
      }
    }
    await saveCards(data);
    return data.cards;
  });
}

// -- Mass-entry hand-off --
//
// For a list too long to travel in a link, the page that opens Mana Pool
// leaves the text here and the content script on manapool.com/add-deck picks
// it up. Kept apart from the shopping list so neither can clobber the other.

const HANDOFF_TEXT_KEY = "massEntryText";
const HANDOFF_AT_KEY = "massEntryAt";

/**
 * How long a hand-off stays valid. Long enough for a slow page load, short
 * enough that a later, unrelated visit to Mass Entry is not pasted into.
 */
export const MASS_ENTRY_HANDOFF_MS = 60_000;

export function saveMassEntryHandoff(text: string): Promise<void> {
  return storageSet({ [HANDOFF_TEXT_KEY]: text, [HANDOFF_AT_KEY]: Date.now() });
}

/**
 * Take the pending hand-off, if there is a fresh one. It is removed as it is
 * read, so it is pasted at most once.
 */
export async function takeMassEntryHandoff(): Promise<string | null> {
  const data = await storageGet([HANDOFF_TEXT_KEY, HANDOFF_AT_KEY]);
  // Storage is untyped, so narrow before using the values.
  const text = typeof data[HANDOFF_TEXT_KEY] === "string" ? (data[HANDOFF_TEXT_KEY] as string) : "";
  const at = typeof data[HANDOFF_AT_KEY] === "number" ? (data[HANDOFF_AT_KEY] as number) : 0;
  if (!text) return null;
  await storageRemove([HANDOFF_TEXT_KEY, HANDOFF_AT_KEY]);
  return Date.now() - at <= MASS_ENTRY_HANDOFF_MS ? text : null;
}
