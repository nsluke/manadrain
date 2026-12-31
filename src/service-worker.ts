import { addCard, removeCard, updateQuantity, adjustQuantity, toggleFoil, clearCards, loadCards, setOverlayExpanded, updateCardPrices } from "./shared/storage";
import { fetchCardPrices } from "./shared/manapool-api";
import type { CardEntry } from "./shared/types";
import { isTcgplayerUrl } from "./shared/tcgplayer";
import { isManapoolMassEntryUrl } from "./shared/manapool-entry";
import { api, runtime, sendMessage, sendMessageToTab, queryTabs, createTab } from "./shared/browser-api";

const action = api.action;

/** Retry a price lookup that came back empty after this long. */
const PRICE_RETRY_MS = 10 * 60 * 1000;
/** Re-check a price that has been sitting in the list for this long. */
const PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/**
 * Cards priced per round trip. Each batch is written and broadcast as soon as
 * it lands, so a long list fills in progressively and a worker that is torn
 * down part-way through keeps what it already fetched.
 */
const PRICE_BATCH_SIZE = 20;

// Handle messages from content scripts and popup
runtime.onMessage.addListener((message: any, _sender: any, sendResponse: (response?: any) => void) => {
  switch (message?.type) {
    case "ADD_CARD":
      addCard(message.card).then((cards) => {
        broadcastCardsUpdate(cards);
        updateBadge(cards);
        sendResponse({ cards });
        // Fetch price for the new card in the background
        refreshPrices();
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
        refreshPrices();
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
        // Every page load and popup open asks for the list, which makes this
        // the place to put right anything that drifted while nothing was
        // running: the toolbar count, and prices that never arrived.
        updateBadge(data.cards);
        // A lookup that never finished (worker torn down mid-fetch, laptop
        // offline when the card was added) used to stay on "loading price…"
        // until some unrelated add happened to trigger a refresh.
        if (data.cards.some(needsPricing)) refreshPrices();
      });
      return true;

    case "SET_OVERLAY_EXPANDED":
      setOverlayExpanded(message.expanded).then(() => {
        sendResponse({});
      });
      return true;

    case "REFRESH_PRICES":
      refreshPrices().then(() => sendResponse({}));
      return true;

    case "OPEN_TAB":
      // Content scripts ask the background to open the tab: a `window.open`
      // from a page script context is at the mercy of the popup blocker.
      // Only ever the store links this extension builds — never a URL a page
      // could choose.
      if (isTcgplayerUrl(message.url) || isManapoolMassEntryUrl(message.url)) {
        createTab(message.url).then((opened) => sendResponse({ opened }));
      } else {
        sendResponse({ opened: false });
      }
      return true;
  }
  return undefined;
});

function needsPricing(card: CardEntry): boolean {
  if (card.priceStale) return true;
  if (card.manaPoolPrice === undefined) return true;
  const age = Date.now() - (card.pricedAt ?? 0);
  // A lookup that came back empty should be retried later rather than left
  // showing "price unavailable" forever.
  if (card.manaPoolPrice === null) return age > PRICE_RETRY_MS;
  // Foil-only is inferred from live listings, so re-check it periodically —
  // otherwise a card flagged during a stock gap would stay locked to foil.
  if (card.foilOnly) return age > PRICE_RETRY_MS;
  return age > PRICE_MAX_AGE_MS;
}

// Coalesce bursts of price refreshes so we don't spam the API. Callers that
// are superseded still resolve, so no awaiting caller is ever left hanging.
let priceRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let pendingResolvers: Array<() => void> = [];
let refreshInFlight: Promise<void> | null = null;

function refreshPrices(): Promise<void> {
  return new Promise<void>((resolve) => {
    pendingResolvers.push(resolve);
    if (priceRefreshTimer) clearTimeout(priceRefreshTimer);
    priceRefreshTimer = setTimeout(() => {
      priceRefreshTimer = null;
      const resolvers = pendingResolvers;
      pendingResolvers = [];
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
  // One attempt per card-and-finish per run. Keying on the finish lets a card
  // that the lookup just switched to foil-only be re-priced straight away,
  // while still guaranteeing the loop ends.
  const attempted = new Set<string>();
  const attemptKey = (c: CardEntry) => `${c.id}\u0000${c.foil ? "foil" : "nonfoil"}`;

  for (;;) {
    // Always re-read from storage: the list may have changed while the
    // previous batch was on the wire.
    const data = await loadCards();
    const batch = data.cards
      .filter((c) => needsPricing(c) && !attempted.has(attemptKey(c)))
      .slice(0, PRICE_BATCH_SIZE);
    if (batch.length === 0) return;
    for (const c of batch) attempted.add(attemptKey(c));

    const priceMap = await fetchCardPrices(
      batch.map((c) => ({
        id: c.id,
        name: c.name,
        set: c.set,
        collectorNumber: c.collectorNumber,
        foil: c.foil,
      })),
    );
    if (priceMap.size === 0) return;

    const updates = [...priceMap].map(([id, info]) => ({
      id,
      price: info.price,
      available: info.available,
      foilOnly: info.foilOnly,
      imageUrl: info.imageUrl,
    }));
    broadcastCardsUpdate(await updateCardPrices(updates));
  }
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
  // Matches the count bubble on the in-page button.
  action.setBadgeBackgroundColor({ color: "#c0392b" });
  try {
    action.setBadgeTextColor?.({ color: "#ffffff" });
  } catch {
    // Older browsers pick their own text colour.
  }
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
    refreshPrices();
  });
});

runtime.onStartup.addListener(() => {
  loadCards().then((data) => {
    updateBadge(data.cards);
    refreshPrices();
  });
});
