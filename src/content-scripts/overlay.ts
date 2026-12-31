import { CardEntry, formatTcgPlayerEntry, formatMassEntry, describePrinting } from "../shared/types";
import { tcgplayerSearchUrl, tcgplayerMassEntryLink } from "../shared/tcgplayer";
import { manapoolMassEntryLink } from "../shared/manapool-entry";
import { saveMassEntryHandoff } from "../shared/storage";
import { runtime, sendMessage, isExtensionAlive } from "../shared/browser-api";

const OVERLAY_ID = "mana-pool-shopping-overlay";
const SVG_NS = "http://www.w3.org/2000/svg";

/** Rendered size of the card preview, in CSS pixels (a card is 488×680). */
const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 334;

type SortMode = "recent" | "alpha" | "price";
type ToastKind = "success" | "info" | "error";

let overlayRoot: ShadowRoot | null = null;
let expanded = false;
let cards: CardEntry[] = [];
let sortMode: SortMode = "recent";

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
    button { font: inherit; }
    button:focus-visible, a:focus-visible {
      outline: 2px solid #e6c453;
      outline-offset: 2px;
    }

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
      background: linear-gradient(135deg, #b8942e, #e6c453);
      border: 2px solid #1a1410;
      color: #1a1410;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 0 0 1.5px rgba(230, 196, 83, 0.9), 0 4px 16px rgba(0, 0, 0, 0.45);
      transition: transform 0.15s, box-shadow 0.15s;
      position: relative;
    }
    .fab:hover {
      transform: scale(1.08);
      box-shadow: 0 0 0 1.5px rgba(230, 196, 83, 1), 0 6px 20px rgba(0, 0, 0, 0.55);
    }
    .fab svg { width: 28px; height: 28px; display: block; }
    .fab .badge {
      position: absolute;
      top: -6px;
      right: -6px;
      background: #c0392b;
      color: white;
      border: 2px solid #1a1410;
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      min-width: 22px;
      height: 22px;
      border-radius: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 5px;
    }
    .fab .badge[hidden] { display: none; }

    .panel {
      display: none;
      width: min(360px, calc(100vw - 24px));
      /* Never taller than the window: the header and the buy button must both stay reachable. */
      max-height: min(520px, calc(100vh - 104px));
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
      gap: 10px;
      padding: 10px 10px 10px 16px;
      background: #231e17;
      border-bottom: 1px solid #6b5a3e;
      box-shadow: 0 1px 0 rgba(201, 168, 76, 0.15);
      flex-shrink: 0;
    }
    .panel-header h3 {
      font-family: 'Cinzel', 'Palatino Linotype', 'Book Antiqua', Georgia, serif;
      font-size: 15px;
      font-weight: 700;
      color: #c9a84c;
      letter-spacing: 0.5px;
      white-space: nowrap;
    }
    .panel-header .total {
      flex: 1;
      text-align: right;
      font-size: 12px;
      color: #c9a84c;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .icon-btn {
      width: 26px;
      height: 26px;
      flex-shrink: 0;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #8a7d6b;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: color 0.1s, background 0.1s;
    }
    .icon-btn:hover { color: #e8dcc8; background: #2a2318; }

    .sort-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 16px;
      background: #231e17;
      border-bottom: 1px solid #6b5a3e;
      flex-shrink: 0;
    }
    .sort-label {
      color: #8a7d6b;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      margin-right: 2px;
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
      flex: 1 1 auto;
      min-height: 72px;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: #6b5a3e transparent;
    }
    .card-list::-webkit-scrollbar { width: 6px; }
    .card-list::-webkit-scrollbar-track { background: transparent; }
    .card-list::-webkit-scrollbar-thumb { background: #6b5a3e; border-radius: 3px; }

    .card-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px 8px 16px;
      transition: background 0.1s;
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
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .card-price {
      font-size: 11px;
      color: #c9a84c;
      margin-top: 1px;
    }
    .card-price.loading {
      color: #8a7d6b;
      font-style: italic;
    }

    .qty-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .qty-btn {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      border: 1px solid #4a3f2e;
      background: #231e17;
      color: #c9a84c;
      font-size: 14px;
      line-height: 1;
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
      font-variant-numeric: tabular-nums;
    }

    .foil-btn {
      padding: 0 6px;
      height: 24px;
      flex-shrink: 0;
      border-radius: 6px;
      border: 1px solid #4a3f2e;
      background: #231e17;
      color: #8a7d6b;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.1s, color 0.1s, border-color 0.1s;
    }
    .foil-btn:hover { background: #2a2318; color: #c9a84c; }
    .foil-btn.active {
      color: #e6c453;
      border-color: #e6c453;
      background: rgba(230, 196, 83, 0.15);
    }
    .foil-btn.foil-only { cursor: help; }

    .delete-btn {
      width: 24px;
      height: 24px;
      flex-shrink: 0;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #8a7d6b;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: color 0.1s, background 0.1s;
    }
    .delete-btn:hover { color: #e74c3c; background: rgba(192, 57, 43, 0.15); }

    .panel-actions {
      padding: 10px 16px 12px;
      background: #231e17;
      border-top: 1px solid #6b5a3e;
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }
    .btn-row {
      display: flex;
      gap: 6px;
    }
    .action-btn {
      flex: 1;
      min-width: 0;
      padding: 8px 10px;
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
      padding: 10px 12px;
      background: linear-gradient(180deg, #c9a84c 0%, #9e7b2f 100%);
      color: #1a1410;
      border: 1px solid #d4af37;
      box-shadow: 0 2px 4px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.15);
    }
    .btn-danger {
      background: transparent;
      color: #8a7d6b;
      border: 1px solid #4a3f2e;
    }
    .btn-danger:hover { color: #e74c3c; border-color: #c0392b; opacity: 1; }
    .btn-secondary {
      padding: 8px 6px;
      background: #2a2318;
      color: #c9a84c;
      border: 1px solid #6b5a3e;
      /* Two to a row: a little tighter so each label stays on one line. */
      font-size: 10px;
      letter-spacing: 0.4px;
    }

    .empty-state {
      padding: 28px 16px;
      text-align: center;
      color: #8a7d6b;
      font-size: 13px;
      line-height: 1.5;
    }
    .empty-state .icon { font-size: 30px; margin-bottom: 6px; }

    .card-tooltip {
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
      width: ${PREVIEW_WIDTH}px;
      height: ${PREVIEW_HEIGHT}px;
      border-radius: 12px;
      overflow: hidden;
      background: #231e17;
      box-shadow: 0 8px 32px rgba(0,0,0,0.7), 0 0 0 2px #6b5a3e;
      display: none;
    }
    .card-tooltip.show { display: block; }
    .card-tooltip img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
      opacity: 0;
      transition: opacity 0.12s;
    }
    .card-tooltip.loaded img { opacity: 1; }

    .toast {
      position: fixed;
      bottom: 28px;
      right: 86px;
      max-width: min(320px, calc(100vw - 110px));
      background: #2d8a4e;
      color: white;
      padding: 8px 14px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
      font-size: 13px;
      font-weight: 600;
      line-height: 1.35;
      opacity: 0;
      transform: translateY(4px);
      transition: opacity 0.2s, transform 0.2s;
      pointer-events: none;
      z-index: 2147483647;
    }
    .toast.info { background: #231e17; color: #e8dcc8; border-color: #6b5a3e; }
    .toast.error { background: #a93226; }
    .toast.show { opacity: 1; transform: translateY(0); }

    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; }
    }
  `;
}

type Child = Node | string;

/** Create an element. Markup is never parsed from strings anywhere in this file. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "class") node.className = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function svg(tag: string, attrs: Record<string, string>, ...children: Node[]): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** Two overlapping cards. */
function buildFabIcon(): SVGElement {
  return svg(
    "svg",
    { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" },
    svg("rect", {
      x: "9", y: "3.5", width: "10.5", height: "14.5", rx: "1.8",
      fill: "#1a1410", opacity: "0.45", transform: "rotate(9 14 11)",
    }),
    svg("rect", {
      x: "4.5", y: "6", width: "10.5", height: "14.5", rx: "1.8",
      fill: "#1a1410", stroke: "#e6c453", "stroke-width": "1",
    }),
  );
}

function buildOverlay(root: ShadowRoot) {
  const style = el("style");
  style.textContent = getStyles();

  const sortButton = (mode: SortMode, label: string) =>
    el(
      "button",
      {
        class: `sort-btn${mode === sortMode ? " active" : ""}`,
        type: "button",
        "data-sort": mode,
        "aria-pressed": String(mode === sortMode),
      },
      label,
    );

  const panel = el(
    "div",
    { class: "panel", id: "panel", role: "region", "aria-label": "ManaDrain shopping list" },
    el(
      "div",
      { class: "panel-header" },
      el("h3", {}, "ManaDrain List"),
      el("span", { class: "total", id: "total-info" }),
      el("button", { class: "icon-btn", id: "btn-close", type: "button", "aria-label": "Close list", title: "Close" }, "\u00d7"),
    ),
    el(
      "div",
      { class: "sort-bar", role: "group", "aria-label": "Sort list" },
      el("span", { class: "sort-label" }, "Sort"),
      sortButton("recent", "Recent"),
      sortButton("alpha", "A-Z"),
      sortButton("price", "Price"),
    ),
    el("div", { class: "card-list", id: "card-list" }),
    el(
      "div",
      { class: "panel-actions" },
      el("button", { class: "action-btn btn-primary", id: "btn-tcgplayer", type: "button" }, "Buy on TCGPlayer"),
      el(
        "div",
        { class: "btn-row" },
        el("button", { class: "action-btn btn-secondary", id: "btn-copy", type: "button" }, "Copy for Mana Pool"),
        el("button", { class: "action-btn btn-secondary", id: "btn-open", type: "button" }, "Open Mana Pool"),
      ),
      el("button", { class: "action-btn btn-danger", id: "btn-clear", type: "button" }, "Clear List"),
    ),
  );

  const badge = el("span", { class: "badge", id: "fab-badge" }, "0");
  badge.hidden = true;
  const fab = el(
    "button",
    { class: "fab", id: "fab", type: "button", "aria-expanded": "false", "aria-controls": "panel" },
    buildFabIcon(),
    badge,
  );

  root.append(
    style,
    el("div", { class: "overlay-container" }, panel, fab),
    el("div", { class: "card-tooltip", id: "tooltip" }, el("img", { id: "tooltip-img", alt: "" })),
    el("div", { class: "toast", id: "toast", role: "status", "aria-live": "polite" }),
  );
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(message: string, kind: ToastKind = "success", duration = 2200) {
  if (!overlayRoot) return;
  const toast = overlayRoot.getElementById("toast")!;
  toast.textContent = message;
  toast.className = `toast ${kind} show`;
  // One timer for the one toast: a second message must not be cut short by
  // the first message's timeout.
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), duration);
}

let reloadNoticeAt = 0;

/**
 * After the extension updates, the copy of this script already running in an
 * open tab can no longer reach it. Say so, rather than letting every click
 * appear to work and then quietly do nothing.
 */
function showReloadNotice() {
  if (Date.now() - reloadNoticeAt < 4000) return;
  reloadNoticeAt = Date.now();
  showToast("ManaDrain was updated. Reload this page to keep using it.", "error", 6000);
}

/** Counts list broadcasts received, so an answer can tell whether it has been overtaken. */
let broadcastsSeen = 0;

/**
 * Send a message to the background and apply the list it answers with.
 *
 * The answer is a fast path: the same change also arrives as a broadcast, and
 * broadcasts are the ordered source of truth. If one landed while this request
 * was in flight it is at least as new as the answer, so the answer is dropped
 * rather than allowed to roll the list back.
 */
function request(message: unknown): Promise<{ cards?: CardEntry[] } | undefined> {
  if (!isExtensionAlive()) {
    showReloadNotice();
    return Promise.resolve(undefined);
  }
  const sentAt = broadcastsSeen;
  return sendMessage<{ cards?: CardEntry[] }>(message).then((response) => {
    if (response === undefined && !isExtensionAlive()) showReloadNotice();
    if (response && Array.isArray(response.cards)) {
      if (sentAt === broadcastsSeen) applyCards(response.cards);
    } else {
      // No answer: put the page's buttons back in step with the real list,
      // since they flip optimistically on click.
      cardUpdateListeners.forEach((cb) => cb());
    }
    return response;
  });
}

function applyCards(next: CardEntry[]) {
  cards = next;
  renderCardList();
  cardUpdateListeners.forEach((cb) => cb());
}

function setExpanded(next: boolean) {
  expanded = next;
  if (!overlayRoot) return;
  overlayRoot.getElementById("panel")!.classList.toggle("open", expanded);
  overlayRoot.getElementById("fab")!.setAttribute("aria-expanded", String(expanded));
  if (!expanded) hideTooltip();
}

function renderCardList() {
  if (!overlayRoot) return;
  const list = overlayRoot.getElementById("card-list")!;
  const totalInfo = overlayRoot.getElementById("total-info")!;
  const badge = overlayRoot.getElementById("fab-badge")!;
  const fab = overlayRoot.getElementById("fab")!;

  const totalQty = cards.reduce((s, c) => s + c.quantity, 0);
  const countLabel = `${totalQty} card${totalQty !== 1 ? "s" : ""}`;
  badge.textContent = totalQty > 999 ? "999+" : String(totalQty);
  badge.hidden = totalQty === 0;
  fab.setAttribute("aria-label", `ManaDrain shopping list, ${countLabel}`);
  fab.title = `ManaDrain list (${countLabel})`;

  const totalPrice = cards.reduce((s, c) => {
    if (c.manaPoolPrice != null) return s + c.manaPoolPrice * c.quantity;
    return s;
  }, 0);
  const priceStr = totalPrice > 0 ? ` | ~$${totalPrice.toFixed(2)}` : "";
  totalInfo.textContent = `${countLabel}${priceStr}`;

  if (tooltipCardId && !cards.some((c) => c.id === tooltipCardId)) hideTooltip();

  if (cards.length === 0) {
    list.replaceChildren(
      el(
        "div",
        { class: "empty-state" },
        el("div", { class: "icon" }, "\u{1F0CF}"),
        "No cards yet.",
        el("br"),
        "Hover a card and click + to add it.",
      ),
    );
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
  const item = el("div", { class: "card-item" });
  item.dataset.id = c.id;

  const nameLink = el("a", { class: "card-name", target: "_blank", rel: "noopener noreferrer" }, c.name);
  nameLink.href = tcgplayerSearchUrl(c.name);
  nameLink.title = `Find ${c.name} on TCGPlayer`;

  const price = el("div", { class: "card-price" });
  if (c.manaPoolPrice != null) {
    price.textContent = `$${(c.manaPoolPrice * c.quantity).toFixed(2)}${c.manaPoolAvailable ? "" : " · out of stock"}`;
  } else if (isPriceLoading(c)) {
    price.classList.add("loading");
    price.textContent = "loading price…";
  } else {
    price.textContent = "price unavailable";
  }

  item.append(el("div", { class: "card-info" }, nameLink, el("div", { class: "card-meta" }, describePrinting(c)), price));

  const foilBtn = actionButton(
    `foil-btn${c.foil ? " active" : ""}${c.foilOnly ? " foil-only" : ""}`,
    "foil",
    "Foil",
    c.id,
    c.foilOnly ? `${c.name} is only available in foil` : `Foil ${c.name}`,
  );
  foilBtn.setAttribute("aria-pressed", String(!!c.foil));
  item.appendChild(foilBtn);

  item.appendChild(
    el(
      "div",
      { class: "qty-controls" },
      actionButton("qty-btn", "dec", "\u2212", c.id, `One fewer ${c.name}`),
      el("span", { class: "qty-value", "aria-label": `Quantity ${c.quantity}` }, String(c.quantity)),
      actionButton("qty-btn", "inc", "+", c.id, `One more ${c.name}`),
    ),
  );

  item.appendChild(actionButton("delete-btn", "delete", "\u00d7", c.id, `Remove ${c.name}`));
  return item;
}

function actionButton(className: string, action: string, label: string, id: string, description: string): HTMLButtonElement {
  const btn = el("button", { class: className, type: "button", "aria-label": description, title: description }, label);
  btn.dataset.action = action;
  btn.dataset.id = id;
  return btn;
}

/** A price is still pending until a lookup has actually written a result. */
function isPriceLoading(c: CardEntry): boolean {
  return c.manaPoolPrice === undefined || c.priceStale === true;
}

// -- Card preview --

let tooltipCardId: string | null = null;

/**
 * Where to load a card's picture from. The direct CDN URL resolved by the
 * background is preferred: the API redirect below is blocked by the
 * content-security policy of at least one supported site.
 */
function previewUrl(c: CardEntry): string {
  if (c.imageUrl) return c.imageUrl;
  // set/number/name come from scraped page content, so path-encode them —
  // otherwise a crafted value could redirect the preview off api.scryfall.com.
  if (c.set && c.collectorNumber) {
    return `https://api.scryfall.com/cards/${encodeURIComponent(c.set.toLowerCase())}/${encodeURIComponent(c.collectorNumber)}?format=image&version=normal`;
  }
  return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(c.name)}&format=image&version=normal`;
}

function hideTooltip() {
  tooltipCardId = null;
  overlayRoot?.getElementById("tooltip")?.classList.remove("show", "loaded");
}

/**
 * Show the preview beside the panel, level with the hovered row. It used to
 * trail the pointer, which put it squarely over the quantity and delete
 * buttons of the row being used and let it run off the bottom of the window.
 */
function showTooltip(row: HTMLElement) {
  if (!overlayRoot) return;
  const card = cards.find((c) => c.id === row.dataset.id);
  if (!card) return hideTooltip();

  const tooltip = overlayRoot.getElementById("tooltip")!;
  const img = overlayRoot.getElementById("tooltip-img") as HTMLImageElement;
  const panelRect = overlayRoot.getElementById("panel")!.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();

  const left = panelRect.left - PREVIEW_WIDTH - 12;
  // No room beside the panel (a narrow window): better no preview than one on top of the list.
  if (left < 8) return hideTooltip();
  const centred = rowRect.top + rowRect.height / 2 - PREVIEW_HEIGHT / 2;
  const top = Math.max(8, Math.min(centred, window.innerHeight - PREVIEW_HEIGHT - 8));
  tooltip.style.left = `${Math.round(left)}px`;
  tooltip.style.top = `${Math.round(top)}px`;

  if (tooltipCardId !== card.id) {
    tooltipCardId = card.id;
    // Blank until the new picture arrives, so the previous card never shows
    // under the wrong name.
    tooltip.classList.remove("loaded");
    img.src = previewUrl(card);
  }
  tooltip.classList.add("show");
}

function setupEvents() {
  if (!overlayRoot) return;
  const root = overlayRoot;

  const fab = root.getElementById("fab")!;
  const panel = root.getElementById("panel")!;
  const list = root.getElementById("card-list")!;
  const tooltip = root.getElementById("tooltip")!;
  const tooltipImg = root.getElementById("tooltip-img") as HTMLImageElement;

  // Sort buttons
  const sortButtons = root.querySelectorAll<HTMLElement>(".sort-btn");
  sortButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      sortMode = btn.dataset.sort as SortMode;
      sortButtons.forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderCardList();
    });
  });

  const toggle = (next: boolean) => {
    setExpanded(next);
    sendMessage({ type: "SET_OVERLAY_EXPANDED", expanded: next });
  };
  fab.addEventListener("click", () => toggle(!expanded));
  root.getElementById("btn-close")!.addEventListener("click", () => {
    toggle(false);
    fab.focus();
  });
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    toggle(false);
    fab.focus();
  });

  // Card list interactions (delegated)
  list.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest("[data-action]") as HTMLElement | null;
    if (!btn) return;

    const action = btn.dataset.action;
    const id = btn.dataset.id!;

    // Send a delta, not an absolute quantity: `cards` is only refreshed when
    // the background answers, so two fast clicks both computed from the same
    // stale value and the second silently undid the first.
    if (action === "inc") {
      request({ type: "ADJUST_QUANTITY", id, delta: 1 });
    } else if (action === "dec") {
      request({ type: "ADJUST_QUANTITY", id, delta: -1 });
    } else if (action === "foil") {
      const card = cards.find((c) => c.id === id);
      if (card?.foilOnly) {
        showToast(`${card.name} is only available in foil`, "info");
        return;
      }
      request({ type: "TOGGLE_FOIL", id });
    } else if (action === "delete") {
      request({ type: "REMOVE_CARD", id });
    }
  });

  // Card preview. mouseover/mouseout bubble out of every child, so only react
  // when the pointer actually changes rows; otherwise the preview flickered as
  // it crossed from the name to the price to a button.
  list.addEventListener("mouseover", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".card-item");
    if (row) showTooltip(row);
  });
  list.addEventListener("mouseout", (e) => {
    const to = (e as MouseEvent).relatedTarget as Node | null;
    const stillOnARow = to instanceof Element && list.contains(to) && to.closest(".card-item") != null;
    if (!stillOnARow) hideTooltip();
  });
  list.addEventListener("scroll", hideTooltip, { passive: true });
  tooltipImg.addEventListener("load", () => tooltip.classList.add("loaded"));
  tooltipImg.addEventListener("error", hideTooltip);

  root.getElementById("btn-tcgplayer")!.addEventListener("click", buyOnTcgplayer);
  root.getElementById("btn-copy")!.addEventListener("click", copyForManapool);
  root.getElementById("btn-open")!.addEventListener("click", openManapool);

  root.getElementById("btn-clear")!.addEventListener("click", () => {
    if (cards.length === 0) return;
    request({ type: "CLEAR_CARDS" });
  });
}

/** Resolve after `promise` settles or `ms` elapses, whichever is first. */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    setTimeout(done, ms);
    promise.then(done, done);
  });
}

/** Copy text, resolving to whether it worked. Never rejects, never hangs. */
async function copyToClipboard(text: string): Promise<boolean> {
  let copied = false;
  try {
    const write = navigator.clipboard.writeText(text).then(() => {
      copied = true;
    });
    // Bounded, so a caller about to open a tab finishes the copy before that
    // tab takes focus away from this page — but is never left waiting on it.
    await settleWithin(write, 500);
  } catch {
    // Clipboard unavailable (insecure page, permission denied).
  }
  return copied;
}

/** Open one of the store links, through the background when it is reachable. */
async function openStoreTab(url: string) {
  const response = isExtensionAlive()
    ? await sendMessage<{ opened?: boolean }>({ type: "OPEN_TAB", url })
    : undefined;
  if (!response?.opened) window.open(url, "_blank", "noopener");
}

function listIsEmpty(): boolean {
  if (cards.length > 0) return false;
  showToast("Your list is empty", "info");
  return true;
}

async function buyOnTcgplayer() {
  if (listIsEmpty()) return;
  const link = tcgplayerMassEntryLink(cards);

  // The list rides in the link whenever it fits. It is copied as well, so a
  // list too long for a URL can still be pasted into Mass Entry by hand.
  const copied = await copyToClipboard(formatTcgPlayerEntry(cards));

  if (link.prefilled) showToast("Opening TCGPlayer with your list…");
  else if (copied) showToast("List copied. Paste it into TCGPlayer Mass Entry.", "success", 5000);
  else showToast("Your list is too long to send. Copy it from the ManaDrain popup.", "error", 6000);

  await openStoreTab(link.url);
}

async function copyForManapool() {
  if (listIsEmpty()) return;
  if (await copyToClipboard(formatMassEntry(cards))) showToast("Copied for Mana Pool");
  else showToast("Could not copy. Use Copy as Text in the ManaDrain popup.", "error", 5000);
}

async function openManapool() {
  if (listIsEmpty()) return;
  const link = manapoolMassEntryLink(cards);

  if (link.prefilled) {
    showToast("Opening Mana Pool with your list…");
  } else {
    // Too long for a link. Leave the list for the Mana Pool page to pick up,
    // and put it on the clipboard as well in case that does not happen.
    const text = formatMassEntry(cards);
    await saveMassEntryHandoff(text);
    const copied = await copyToClipboard(text);
    showToast(
      copied ? "Opening Mana Pool. Your list is also on the clipboard." : "Opening Mana Pool…",
      "success",
      5000,
    );
  }

  await openStoreTab(link.url);
}

/**
 * Put the host back if the page removes it. Sites that hydrate the whole
 * document clear out <body> when they re-render, and without this the panel
 * was simply gone for the rest of the visit. The element is re-attached as-is,
 * so its shadow tree, state and listeners all survive.
 */
function keepAttached(host: HTMLElement) {
  let recent = 0;
  let windowStart = Date.now();
  const observer = new MutationObserver(() => {
    if (host.isConnected) return;
    // A page that removes it over and over wins; do not fight in a loop.
    if (Date.now() - windowStart > 10_000) {
      windowStart = Date.now();
      recent = 0;
    }
    if (++recent > 20) return observer.disconnect();
    (document.body ?? document.documentElement).appendChild(host);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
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
  buildOverlay(overlayRoot);
  setupEvents();
  renderCardList();
  keepAttached(host);

  // Load initial state
  sendMessage<{ cards?: CardEntry[]; overlayExpanded?: boolean }>({ type: "GET_CARDS" }).then(
    (response) => {
      // The page's own buttons were built before this response arrived, so
      // they still show "+" for cards already in the list; applyCards syncs
      // them. Previously only a CARDS_UPDATED broadcast did this, which never
      // fires on a plain page load.
      if (response?.cards) applyCards(response.cards);
      if (response?.overlayExpanded) setExpanded(true);
    },
  );

  // Listen for card updates from service worker
  runtime.onMessage.addListener((msg: any) => {
    if (msg?.type === "CARDS_UPDATED" && Array.isArray(msg.cards)) {
      broadcastsSeen++;
      applyCards(msg.cards);
    }
  });
}

export function getCards(): CardEntry[] {
  return cards;
}

export function removeCardById(id: string) {
  request({ type: "REMOVE_CARD", id });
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
  request({
    type: "ADD_CARD",
    card: {
      name,
      set,
      collectorNumber,
      addedFrom: source || window.location.hostname,
    },
  }).then((response) => {
    // Only claim success when the background actually answered.
    if (response) showToast(`Added: ${name}`);
  });
}
