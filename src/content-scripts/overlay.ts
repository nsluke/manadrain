import { CardEntry, formatTcgPlayerEntry } from "../shared/types";
import { tcgplayerSearchUrl, tcgplayerMassEntryUrl } from "../shared/tcgplayer";
import { runtime, sendMessage } from "../shared/browser-api";

const OVERLAY_ID = "mana-pool-shopping-overlay";
const SCRYFALL_IMG = "https://api.scryfall.com/cards/named?exact=";

let overlayRoot: ShadowRoot | null = null;
let expanded = false;
let cards: CardEntry[] = [];
let sortMode: "recent" | "alpha" | "price" = "recent";

function getStyles(): string {
  // Note: no webfont @import here. Pulling Cinzel from fonts.googleapis.com would
  // announce every page the user visits to a third party, and the request is
  // blocked outright by strict host-page CSPs — so the panel falls back to a
  // local serif stack instead.
  return `
    :host {
      all: initial;
      font-family: 'Segoe UI', Roboto, -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 14px;
      color: #e8dcc8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }

    .overlay-container {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    }

    .fab {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      background: linear-gradient(135deg, #b8942e, #d4af37);
      border: 2px solid #c9a84c;
      color: #1a1410;
      font-size: 22px;
      font-weight: 700;
      font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 4px 16px rgba(184, 148, 46, 0.4);
      transition: transform 0.15s, box-shadow 0.15s;
      position: relative;
    }
    .fab:hover {
      transform: scale(1.08);
      box-shadow: 0 6px 20px rgba(184, 148, 46, 0.55);
    }
    .fab .badge {
      position: absolute;
      top: -4px;
      right: -4px;
      background: #c0392b;
      color: white;
      font-family: 'Segoe UI', Roboto, sans-serif;
      font-size: 11px;
      font-weight: 700;
      min-width: 20px;
      height: 20px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 5px;
    }

    .panel {
      display: none;
      width: 360px;
      max-height: 480px;
      background: #1a1410;
      border: 1px solid #6b5a3e;
      border-radius: 8px;
      margin-bottom: 10px;
      box-shadow: inset 0 0 0 1px #4a3f2e, 0 8px 32px rgba(0, 0, 0, 0.6);
      flex-direction: column;
      overflow: hidden;
    }
    .panel.open { display: flex; }

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      background: #231e17;
      border-bottom: 1px solid #6b5a3e;
      box-shadow: 0 1px 0 rgba(201, 168, 76, 0.15);
    }
    .panel-header h3 {
      font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
      font-size: 15px;
      font-weight: 700;
      color: #c9a84c;
      letter-spacing: 0.5px;
    }
    .panel-header .total {
      font-size: 12px;
      color: #c9a84c;
    }

    .sort-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 16px;
      background: #231e17;
      border-bottom: 1px solid #6b5a3e;
    }
    .sort-icon {
      color: #6b5f50;
      font-size: 14px;
    }
    .sort-btn {
      padding: 3px 8px;
      border-radius: 4px;
      border: 1px solid #4a3f2e;
      background: transparent;
      color: #8a7d6b;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.1s, color 0.1s;
    }
    .sort-btn:hover { background: #2a2318; color: #c9a84c; }
    .sort-btn.active { background: #2a2318; color: #c9a84c; border-color: #c9a84c; }

    .card-list {
      flex: 1;
      overflow-y: auto;
      padding: 8px 0;
    }
    .card-list::-webkit-scrollbar { width: 6px; }
    .card-list::-webkit-scrollbar-track { background: transparent; }
    .card-list::-webkit-scrollbar-thumb { background: #6b5a3e; border-radius: 3px; }

    .card-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px;
      transition: background 0.1s;
      position: relative;
      border-bottom: 1px solid #231e17;
    }
    .card-item:hover { background: #2a2318; }

    .card-info {
      flex: 1;
      min-width: 0;
    }
    .card-name {
      font-size: 13px;
      font-weight: 600;
      color: #e8dcc8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      text-decoration: none;
      display: block;
    }
    .card-name:hover {
      color: #e6c453;
      text-decoration: underline;
    }
    .card-meta {
      font-size: 11px;
      color: #8a7d6b;
      margin-top: 2px;
    }
    .card-price {
      font-size: 11px;
      color: #c9a84c;
      margin-top: 1px;
    }
    .card-price.loading {
      color: #6b5f50;
      font-style: italic;
    }

    .qty-controls {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .qty-btn {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      border: 1px solid #4a3f2e;
      background: #231e17;
      color: #c9a84c;
      font-size: 14px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.1s;
    }
    .qty-btn:hover { background: #2a2318; }
    .qty-value {
      font-size: 13px;
      font-weight: 600;
      color: #e8dcc8;
      min-width: 20px;
      text-align: center;
    }

    .foil-btn {
      padding: 0 6px;
      height: 24px;
      border-radius: 6px;
      border: 1px solid #4a3f2e;
      background: #231e17;
      color: #6b5f50;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.1s, color 0.1s, border-color 0.1s;
    }
    .foil-btn:hover { background: #2a2318; }
    .foil-btn.active {
      color: #e6c453;
      border-color: #e6c453;
      background: rgba(230, 196, 83, 0.15);
    }
    .foil-btn.foil-only {
      cursor: default;
      opacity: 0.85;
    }
    .foil-only-toast {
      position: absolute;
      bottom: calc(100% + 6px);
      left: 50%;
      transform: translateX(-50%);
      background: #231e17;
      border: 1px solid #6b5a3e;
      color: #e6c453;
      font-size: 10px;
      padding: 4px 8px;
      border-radius: 6px;
      white-space: nowrap;
      pointer-events: none;
      z-index: 100001;
      animation: fadeOut 2s forwards;
    }
    @keyframes fadeOut {
      0%, 70% { opacity: 1; }
      100% { opacity: 0; }
    }

    .delete-btn {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #6b5f50;
      font-size: 14px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: color 0.1s, background 0.1s;
    }
    .delete-btn:hover { color: #c0392b; background: rgba(192, 57, 43, 0.1); }

    .panel-actions {
      padding: 10px 16px;
      background: #231e17;
      border-top: 1px solid #6b5a3e;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .btn-row {
      display: flex;
      gap: 6px;
    }
    .action-btn {
      flex: 1;
      padding: 8px 12px;
      border-radius: 6px;
      border: none;
      font-family: 'Cinzel', 'Palatino Linotype', Georgia, serif;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.8px;
      cursor: pointer;
      transition: opacity 0.15s;
    }
    .action-btn:hover { opacity: 0.85; }
    .btn-primary {
      background: linear-gradient(180deg, #c9a84c 0%, #9e7b2f 100%);
      color: #1a1410;
      border: 1px solid #d4af37;
      box-shadow: 0 2px 4px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.15);
    }
    .btn-secondary {
      background: #2a2318;
      color: #c9a84c;
      border: 1px solid #6b5a3e;
    }
    .btn-danger {
      background: transparent;
      color: #8a7d6b;
      border: 1px solid #4a3f2e;
    }
    .btn-danger:hover { color: #c0392b; border-color: #c0392b; }
    .btn-disabled {
      background: #2a2318;
      color: #6b5f50;
      border: 1px solid #4a3f2e;
      cursor: default;
      opacity: 0.6;
    }
    .btn-disabled:hover { opacity: 0.6; }

    .empty-state {
      padding: 32px 16px;
      text-align: center;
      color: #6b5f50;
      font-size: 13px;
    }
    .empty-state .icon { font-size: 32px; margin-bottom: 8px; }

    .card-tooltip {
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 8px 32px rgba(0,0,0,0.7), 0 0 0 2px #6b5a3e;
      display: none;
    }
    .card-tooltip img {
      display: block;
      width: 240px;
      height: auto;
      border-radius: 12px;
    }

    .toast {
      position: fixed;
      bottom: 84px;
      right: 20px;
      background: #2d8a4e;
      color: white;
      padding: 8px 16px;
      border-radius: 6px;
      border: 1px solid #6b5a3e;
      font-size: 13px;
      font-weight: 600;
      opacity: 0;
      transition: opacity 0.2s;
      pointer-events: none;
      z-index: 2147483647;
    }
    .toast.show { opacity: 1; }
  `;
}

function buildHTML(): string {
  return `
    <style>${getStyles()}</style>
    <div class="overlay-container">
      <div class="panel" id="panel">
        <div class="panel-header">
          <h3>ManaDrain List</h3>
          <span class="total" id="total-info"></span>
        </div>
        <div class="sort-bar">
          <span class="sort-icon">&#x21C5;</span>
          <button class="sort-btn active" data-sort="recent">Recent</button>
          <button class="sort-btn" data-sort="alpha">A-Z</button>
          <button class="sort-btn" data-sort="price">Price</button>
        </div>
        <div class="card-list" id="card-list"></div>
        <div class="panel-actions">
          <div class="btn-row">
            <button class="action-btn btn-primary" id="btn-tcgplayer">Buy on TCGPlayer</button>
          </div>
          <div class="btn-row">
            <button class="action-btn btn-disabled" id="btn-copy" disabled title="Coming soon">Copy for Mana Pool (coming soon)</button>
            <button class="action-btn btn-disabled" id="btn-open" disabled title="Coming soon">Open Mana Pool (coming soon)</button>
          </div>
          <div class="btn-row">
            <button class="action-btn btn-danger" id="btn-clear">Clear List</button>
          </div>
        </div>
      </div>
      <button class="fab" id="fab">
        <span id="fab-icon">&#x2B23;</span>
        <span class="badge" id="fab-badge" style="display:none">0</span>
      </button>
    </div>
    <div class="card-tooltip" id="tooltip">
      <img id="tooltip-img" src="" alt="" />
    </div>
    <div class="toast" id="toast"></div>
  `;
}

function showToast(message: string) {
  if (!overlayRoot) return;
  const toast = overlayRoot.getElementById("toast")!;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 1800);
}

function renderCardList() {
  if (!overlayRoot) return;
  const list = overlayRoot.getElementById("card-list")!;
  const totalInfo = overlayRoot.getElementById("total-info")!;
  const badge = overlayRoot.getElementById("fab-badge")!;

  const totalQty = cards.reduce((s, c) => s + c.quantity, 0);
  badge.textContent = String(totalQty);
  badge.style.display = totalQty > 0 ? "flex" : "none";

  // Update extension badge via service worker
  sendMessage({ type: "UPDATE_BADGE", count: totalQty });

  const totalPrice = cards.reduce((s, c) => {
    if (c.manaPoolPrice != null) return s + c.manaPoolPrice * c.quantity;
    return s;
  }, 0);
  const priceStr = totalPrice > 0 ? ` | ~$${totalPrice.toFixed(2)}` : "";
  totalInfo.textContent = `${totalQty} card${totalQty !== 1 ? "s" : ""}${priceStr}`;

  if (cards.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const icon = document.createElement("div");
    icon.className = "icon";
    icon.textContent = "🃏";
    empty.appendChild(icon);
    empty.append("No cards yet.");
    empty.appendChild(document.createElement("br"));
    empty.append("Click + on any card to add it.");
    list.replaceChildren(empty);
    return;
  }

  const sorted = [...cards].sort((a, b) => {
    if (sortMode === "alpha") return a.name.localeCompare(b.name);
    if (sortMode === "price") {
      const pa = a.manaPoolPrice ?? -1;
      const pb = b.manaPoolPrice ?? -1;
      return pb - pa; // highest first
    }
    return b.addedAt - a.addedAt; // most recent first
  });

  // Built with DOM APIs rather than an HTML string: card names, set codes and
  // collector numbers are scraped from untrusted page DOM, and interpolating
  // them into markup let a crafted card name break out of an attribute and
  // inject event handlers that then fired on every other supported site.
  list.replaceChildren(...sorted.map(buildCardRow));
}

function buildCardRow(c: CardEntry): HTMLElement {
  const item = document.createElement("div");
  item.className = "card-item";
  item.dataset.id = c.id;
  item.dataset.name = c.name;
  if (c.set) item.dataset.set = c.set;
  if (c.collectorNumber) item.dataset.number = c.collectorNumber;

  const info = document.createElement("div");
  info.className = "card-info";

  const nameLink = document.createElement("a");
  nameLink.className = "card-name";
  nameLink.href = tcgplayerSearchUrl(c.name);
  nameLink.target = "_blank";
  nameLink.rel = "noopener noreferrer";
  nameLink.textContent = c.name;
  info.appendChild(nameLink);

  const meta = document.createElement("div");
  meta.className = "card-meta";
  const setPart = c.set ? c.set.toUpperCase() : "";
  const numberPart = c.collectorNumber ? ` #${c.collectorNumber}` : "";
  meta.textContent = `${setPart}${numberPart} · ${c.addedFrom}`;
  info.appendChild(meta);

  const price = document.createElement("div");
  if (c.manaPoolPrice != null) {
    price.className = "card-price";
    price.textContent = `$${(c.manaPoolPrice * c.quantity).toFixed(2)}${c.manaPoolAvailable ? "" : " · out of stock"}`;
  } else if (isPriceLoading(c)) {
    price.className = "card-price loading";
    price.textContent = "loading price…";
  } else {
    price.className = "card-price";
    price.textContent = "price unavailable";
  }
  info.appendChild(price);
  item.appendChild(info);

  const foilBtn = document.createElement("button");
  foilBtn.className = `foil-btn${c.foil ? " active" : ""}${c.foilOnly ? " foil-only" : ""}`;
  foilBtn.dataset.action = "foil";
  foilBtn.dataset.id = c.id;
  foilBtn.title = c.foilOnly ? "This card is only available in foil" : "Toggle foil";
  foilBtn.textContent = "Foil";
  item.appendChild(foilBtn);

  const qty = document.createElement("div");
  qty.className = "qty-controls";
  qty.appendChild(makeQtyButton("dec", "-", c.id));
  const qtyValue = document.createElement("span");
  qtyValue.className = "qty-value";
  qtyValue.textContent = String(c.quantity);
  qty.appendChild(qtyValue);
  qty.appendChild(makeQtyButton("inc", "+", c.id));
  item.appendChild(qty);

  const del = document.createElement("button");
  del.className = "delete-btn";
  del.dataset.action = "delete";
  del.dataset.id = c.id;
  del.textContent = "×";
  item.appendChild(del);

  return item;
}

function makeQtyButton(action: string, label: string, id: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.className = "qty-btn";
  btn.dataset.action = action;
  btn.dataset.id = id;
  btn.textContent = label;
  return btn;
}

/** A price is still pending until a lookup has actually written a result. */
function isPriceLoading(c: CardEntry): boolean {
  return c.manaPoolPrice === undefined || c.priceStale === true;
}

function setupEvents() {
  if (!overlayRoot) return;

  const fab = overlayRoot.getElementById("fab")!;
  const panel = overlayRoot.getElementById("panel")!;
  const tooltip = overlayRoot.getElementById("tooltip")!;
  const tooltipImg = overlayRoot.getElementById(
    "tooltip-img",
  ) as HTMLImageElement;

  // Sort buttons
  overlayRoot.querySelectorAll<HTMLElement>(".sort-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      sortMode = btn.dataset.sort as typeof sortMode;
      overlayRoot!.querySelectorAll(".sort-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderCardList();
    });
  });

  fab.addEventListener("click", () => {
    expanded = !expanded;
    panel.classList.toggle("open", expanded);
    sendMessage({ type: "SET_OVERLAY_EXPANDED", expanded });
  });

  // Card list interactions (delegated)
  overlayRoot.getElementById("card-list")!.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest("[data-action]") as HTMLElement | null;
    if (!btn) return;

    const action = btn.dataset.action;
    const id = btn.dataset.id!;

    // Send a delta, not an absolute quantity: `cards` is only refreshed when a
    // CARDS_UPDATED broadcast arrives, so two fast clicks both computed from
    // the same stale value and the second silently undid the first.
    if (action === "inc") {
      sendMessage({ type: "ADJUST_QUANTITY", id, delta: 1 });
    } else if (action === "dec") {
      sendMessage({ type: "ADJUST_QUANTITY", id, delta: -1 });
    } else if (action === "foil") {
      const card = cards.find((c) => c.id === id);
      if (card?.foilOnly) {
        // Show a small tooltip explaining it's foil-only
        const existing = btn.querySelector(".foil-only-toast");
        if (existing) existing.remove();
        btn.style.position = "relative";
        const toast = document.createElement("span");
        toast.className = "foil-only-toast";
        toast.textContent = "This card is only available in foil!";
        btn.appendChild(toast);
        setTimeout(() => toast.remove(), 2000);
        return;
      }
      sendMessage({ type: "TOGGLE_FOIL", id });
    } else if (action === "delete") {
      sendMessage({ type: "REMOVE_CARD", id });
    }
  });

  // Tooltip on hover — show card image
  overlayRoot
    .getElementById("card-list")!
    .addEventListener("mouseover", (e) => {
      const target = e.target as HTMLElement;
      const cardEl = target.closest(".card-item") as HTMLElement | null;
      if (!cardEl) return;

      const set = cardEl.dataset.set;
      const num = cardEl.dataset.number;

      // set/number/name come from scraped page content, so path-encode them —
      // otherwise a crafted value could redirect the tooltip off api.scryfall.com.
      if (set && num) {
        // Use set/number for exact printing
        tooltipImg.src = `https://api.scryfall.com/cards/${encodeURIComponent(set.toLowerCase())}/${encodeURIComponent(num)}?format=image&version=normal`;
      } else {
        // Fall back to name-based lookup
        const name = cardEl.dataset.name || "";
        if (!name) return;
        tooltipImg.src = `${SCRYFALL_IMG}${encodeURIComponent(name)}&format=image&version=normal`;
      }

      tooltip.style.display = "block";
    });

  overlayRoot
    .getElementById("card-list")!
    .addEventListener("mousemove", (e) => {
      const mouseEvent = e as MouseEvent;
      tooltip.style.left = `${mouseEvent.clientX - 260}px`;
      tooltip.style.top = `${Math.max(10, mouseEvent.clientY - 170)}px`;
    });

  overlayRoot.getElementById("card-list")!.addEventListener("mouseout", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest(".card-item")) {
      tooltip.style.display = "none";
    }
  });

  // Action buttons
  overlayRoot.getElementById("btn-tcgplayer")!.addEventListener("click", () => {
    if (cards.length === 0) return;
    const massEntryText = formatTcgPlayerEntry(cards);
    navigator.clipboard.writeText(massEntryText).then(() => {
      showToast("Card list copied — paste into TCGPlayer Mass Entry");
    }).catch(() => {
      showToast("Opened TCGPlayer Mass Entry");
    });
    window.open(tcgplayerMassEntryUrl(), "_blank");
  });

  overlayRoot.getElementById("btn-clear")!.addEventListener("click", () => {
    if (cards.length === 0) return;
    sendMessage({ type: "CLEAR_CARDS" });
  });
}

let initialized = false;

export function initOverlay() {
  // Guard on a module flag as well as the host element: without it, a second
  // call before the host is attached (or after the host page removes it) would
  // register a duplicate onMessage listener and re-render the list twice per update.
  if (initialized) return;
  if (document.getElementById(OVERLAY_ID)) return;

  if (!document.body) {
    const observer = new MutationObserver(() => {
      if (document.body) {
        observer.disconnect();
        initOverlay();
      }
    });
    observer.observe(document.documentElement, { childList: true });
    return;
  }

  initialized = true;

  const host = document.createElement("div");
  host.id = OVERLAY_ID;
  host.style.cssText =
    "position: fixed; bottom: 0; right: 0; z-index: 2147483647; width: 0; height: 0; overflow: visible;";
  document.body.appendChild(host);

  // Using mode: 'open' is generally safer for content scripts in some browser versions
  overlayRoot = host.attachShadow({ mode: "open" });
  // Static markup only — every value that comes from a page or from storage is
  // inserted later via textContent/dataset in buildCardRow().
  overlayRoot.innerHTML = buildHTML();

  setupEvents();

  // Load initial state
  sendMessage<{ cards?: CardEntry[]; overlayExpanded?: boolean }>({ type: "GET_CARDS" }).then(
    (response) => {
      if (response?.cards) {
        cards = response.cards;
        renderCardList();
        // The page's own buttons were built before this response arrived, so
        // they still show "+" for cards already in the list. Sync them now —
        // previously only a CARDS_UPDATED broadcast did this, which never
        // fires on a plain page load.
        cardUpdateListeners.forEach((cb) => cb());
      }
      if (response?.overlayExpanded) {
        expanded = true;
        overlayRoot?.getElementById("panel")?.classList.add("open");
      }
    },
  );

  // Listen for card updates from service worker
  runtime.onMessage.addListener((msg: any) => {
    if (msg?.type === "CARDS_UPDATED") {
      cards = msg.cards;
      renderCardList();
      cardUpdateListeners.forEach((cb) => cb());
    }
  });
}

export function getCards(): CardEntry[] {
  return cards;
}

export function removeCardById(id: string) {
  sendMessage({ type: "REMOVE_CARD", id });
}

const cardUpdateListeners: Array<() => void> = [];
export function onCardsUpdated(callback: () => void) {
  cardUpdateListeners.push(callback);
}

export function addCardFromSite(
  name: string,
  set?: string,
  collectorNumber?: string,
  source?: string,
) {
  sendMessage({
    type: "ADD_CARD",
    card: {
      name,
      set,
      collectorNumber,
      addedFrom: source || window.location.hostname,
    },
  }).then(() => showToast(`Added: ${name}`));
}
