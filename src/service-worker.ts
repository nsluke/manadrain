import { addCard, removeCard, updateQuantity, adjustQuantity, toggleFoil, clearCards, loadCards, setOverlayExpanded, updateCardPrices } from "./shared/storage";
import { fetchCardPrices } from "./shared/manapool-api";
import type { CardEntry } from "./shared/types";
import { api, runtime, sendMessage, sendMessageToTab, queryTabs } from "./shared/browser-api";

const action = api.action;

/** Retry a price lookup that came back empty after this long. */
const PRICE_RETRY_MS = 10 * 60 * 1000;

// Handle messages from content scripts and popup
runtime.onMessage.addListener((message: any, _sender: any, sendResponse: (response?: any) => void) => {
  switch (message?.type) {
    case "ADD_CARD":
      addCard(message.card).then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
        // Fetch price for the new card in the background
        refreshPrices(cards);
      });
      return true;

    case "REMOVE_CARD":
      removeCard(message.id).then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
      });
      return true;

    case "UPDATE_QUANTITY":
      updateQuantity(message.id, message.quantity).then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
      });
      return true;

    case "ADJUST_QUANTITY":
      adjustQuantity(message.id, message.delta).then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
      });
      return true;

    case "TOGGLE_FOIL":
      toggleFoil(message.id).then((cards) => {
        broadcastCardsUpdate(cards);
        sendResponse({ cards });
        refreshPrices(cards);
      });
      return true;

    case "CLEAR_CARDS":
      clearCards().then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
      });
      return true;

    case "GET_CARDS":
      loadCards().then((data) => {
        sendResponse({ cards: data.cards, overlayExpanded: data.overlayExpanded });
      });
      return true;

    case "SET_OVERLAY_EXPANDED":
      setOverlayExpanded(message.expanded).then(() => {
        sendResponse({});
      });
      return true;

    case "UPDATE_BADGE":
      setBadge(Number(message.count) || 0);
      sendResponse({});
      return true;

    case "REFRESH_PRICES":
      loadCards().then((data) => {
        refreshPrices(data.cards).then(() => sendResponse({}));
      });
      return true;
  }
  return undefined;
});

function needsPricing(card: CardEntry): boolean {
  if (card.priceStale) return true;
  if (card.manaPoolPrice === undefined) return true;
  // A lookup that came back empty should be retried later rather than left
  // showing "price unavailable" forever.
  if (card.manaPoolPrice === null) {
    return Date.now() - (card.pricedAt ?? 0) > PRICE_RETRY_MS;
  }
  // Foil-only is inferred from live listings, so re-check it periodically —
  // otherwise a card flagged during a stock gap would stay locked to foil.
  if (card.foilOnly) {
    return Date.now() - (card.pricedAt ?? 0) > PRICE_RETRY_MS;
  }
  return false;
}

// Coalesce bursts of price refreshes so we don't spam the API. Callers that
// are superseded still resolve, so no awaiting caller is ever left hanging.
let priceRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let pendingResolvers: Array<() => void> = [];
let refreshInFlight: Promise<void> | null = null;

function refreshPrices(cards: CardEntry[]): Promise<void> {
  return new Promise<void>((resolve) => {
    pendingResolvers.push(resolve);
    if (priceRefreshTimer) clearTimeout(priceRefreshTimer);
    priceRefreshTimer = setTimeout(() => {
      priceRefreshTimer = null;
      const resolvers = pendingResolvers;
      pendingResolvers = [];
      // Always re-read from storage: `cards` was captured when the caller ran
      // and may be stale by the time the debounce fires.
      const run = (refreshInFlight ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => doRefresh());
      refreshInFlight = run.catch(() => undefined);
      run.catch((err) => console.warn("Price refresh failed:", err)).then(() => {
        for (const r of resolvers) r();
      });
    }, 500);
  });
}

async function doRefresh(): Promise<void> {
  const data = await loadCards();
  const pending = data.cards.filter(needsPricing);
  if (pending.length === 0) return;

  const lookups = pending.map((c) => ({
    id: c.id,
    name: c.name,
    set: c.set,
    collectorNumber: c.collectorNumber,
    foil: c.foil,
  }));
  const priceMap = await fetchCardPrices(lookups);
  if (priceMap.size === 0) return;

  const updates: { id: string; price: number | null; available: boolean; foilOnly?: boolean }[] = [];
  for (const [id, info] of priceMap) {
    updates.push({ id, price: info.price, available: info.available, foilOnly: info.foilOnly });
  }

  const updatedCards = await updateCardPrices(updates);
  broadcastCardsUpdate(updatedCards);
}

/**
 * Push the new list to every listener: content-script overlays live in tabs,
 * while the popup and the print page are extension pages reached via runtime.
 */
function broadcastCardsUpdate(cards: CardEntry[]) {
  const message = { type: "CARDS_UPDATED", cards };

  // Extension pages (popup, print). Resolves to undefined when none are open.
  sendMessage(message);

  queryTabs({}).then((allTabs) => {
    for (const tab of allTabs) {
      if (tab.id != null) {
        sendMessageToTab(tab.id, message);
      }
    }
  });
}

function setBadge(total: number) {
  action.setBadgeText({ text: total > 0 ? String(total) : "" });
  action.setBadgeBackgroundColor({ color: "#6d28d9" });
}

function updateBadge(cards: CardEntry[]) {
  setBadge(cards.reduce((s, c) => s + c.quantity, 0));
}

/**
 * MV3 service workers are torn down when idle and restarted on the next event,
 * which resets the badge. Restore it whenever this script is evaluated, not
 * just on install/startup.
 */
loadCards().then((data) => updateBadge(data.cards));

runtime.onInstalled.addListener(() => {
  loadCards().then((data) => {
    updateBadge(data.cards);
    refreshPrices(data.cards);
  });
});

runtime.onStartup.addListener(() => {
  loadCards().then((data) => {
    updateBadge(data.cards);
    refreshPrices(data.cards);
  });
});
