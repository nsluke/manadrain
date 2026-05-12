import { CardEntry, StorageData, makeCardId } from "./types";

const STORAGE_KEY = "manaPoolShoppingList";

function defaultData(): StorageData {
  return { cards: [], overlayExpanded: false };
}

/**
 * Get a promise-based storage API that works in both Chrome and Firefox.
 */
const storage = typeof browser !== "undefined" ? browser.storage.local : chrome.storage.local;

export async function loadCards(): Promise<StorageData> {
  try {
    const result = await storage.get(STORAGE_KEY);
    return (result[STORAGE_KEY] as StorageData | undefined) ?? defaultData();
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
    await storage.set({ [STORAGE_KEY]: data });
  } catch (err) {
    console.error("Failed to save cards to storage:", err);
  }
}

export async function addCard(
  card: Omit<CardEntry, "id" | "quantity" | "addedAt">
): Promise<CardEntry[]> {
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
}

export async function removeCard(id: string): Promise<CardEntry[]> {
  const data = await loadCards();
  data.cards = data.cards.filter((c) => c.id !== id);
  await saveCards(data);
  return data.cards;
}

export async function updateQuantity(
  id: string,
  quantity: number
): Promise<CardEntry[]> {
  const data = await loadCards();
  const card = data.cards.find((c) => c.id === id);
  if (card) {
    if (quantity <= 0) {
      data.cards = data.cards.filter((c) => c.id !== id);
    } else {
      card.quantity = quantity;
    }
  }
  await saveCards(data);
  return data.cards;
}

export async function toggleFoil(id: string): Promise<CardEntry[]> {
  const data = await loadCards();
  const card = data.cards.find((c) => c.id === id);
  if (card) {
    // Don't toggle off foil for foil-only cards
    if (card.foilOnly && card.foil) return data.cards;
    card.foil = !card.foil;
    // Reset price so it re-fetches with the correct foil preference
    card.manaPoolPrice = undefined;
    card.manaPoolAvailable = undefined;
  }
  await saveCards(data);
  return data.cards;
}

export async function clearCards(): Promise<CardEntry[]> {
  const data = defaultData();
  await storage.set({ [STORAGE_KEY]: data });
  return data.cards;
}

export async function setOverlayExpanded(expanded: boolean): Promise<void> {
  const data = await loadCards();
  data.overlayExpanded = expanded;
  await storage.set({ [STORAGE_KEY]: data });
}

export async function exportData(): Promise<string> {
  const data = await loadCards();
  return JSON.stringify(data.cards, null, 2);
}

export async function importData(json: string): Promise<CardEntry[]> {
  const cards: CardEntry[] = JSON.parse(json);
  const data = await loadCards();
  data.cards = cards;
  await storage.set({ [STORAGE_KEY]: data });
  return data.cards;
}

export async function updateCardPrices(
  updates: { id: string; price: number | null; available: boolean; foilOnly?: boolean }[]
): Promise<CardEntry[]> {
  const data = await loadCards();
  for (const update of updates) {
    const card = data.cards.find((c) => c.id === update.id);
    if (card) {
      card.manaPoolPrice = update.price;
      card.manaPoolAvailable = update.available;
      if (update.foilOnly != null) {
        card.foilOnly = update.foilOnly;
        // Auto-enable foil for foil-only cards
        if (update.foilOnly && !card.foil) {
          card.foil = true;
        }
      }
    }
  }
  await storage.set({ [STORAGE_KEY]: data });
  return data.cards;
}
