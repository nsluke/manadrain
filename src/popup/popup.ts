import { CardEntry, formatMassEntry, formatTcgPlayerEntry } from "../shared/types";
import { tcgplayerMassEntryUrl } from "../shared/tcgplayer";
import { EXPORT_FORMATS } from "../shared/exportFormats";
import { api, runtime, sendMessage } from "../shared/browser-api";

let cards: CardEntry[] = [];

/**
 * Every element below exists in popup.html. Fail loudly and visibly rather than
 * letting a `!` assertion throw a bare TypeError that silently kills the whole
 * script and leaves the user with a dead popup.
 */
function required<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id) as T | null;
  if (!el) throw new Error(`ManaDrain popup: missing #${id} in popup.html`);
  return el;
}

const cardList = required("card-list");
const emptyState = required("empty-state");
const cardCount = required("card-count");
const toast = required("toast");
const exportBtn = required("btn-export");
const exportMenu = required("export-menu");

function showToast(msg: string) {
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 1800);
}

function render() {
  const totalQty = cards.reduce((s, c) => s + c.quantity, 0);
  const totalPrice = cards.reduce((s, c) => {
    if (c.manaPoolPrice != null) return s + c.manaPoolPrice * c.quantity;
    return s;
  }, 0);
  const priceStr = totalPrice > 0 ? ` | ~$${totalPrice.toFixed(2)}` : "";
  cardCount.textContent = `${totalQty} card${totalQty !== 1 ? "s" : ""}${priceStr}`;

  if (cards.length === 0) {
    emptyState.style.display = "block";
    // Clear any card items but keep empty state
    const items = cardList.querySelectorAll(".card-item");
    items.forEach((i) => i.remove());
    return;
  }

  emptyState.style.display = "none";

  // Remove existing card items
  const items = cardList.querySelectorAll(".card-item");
  items.forEach((i) => i.remove());

  for (const c of cards) {
    cardList.appendChild(buildCardRow(c));
  }
}

/**
 * Built with DOM APIs, not an HTML string. The popup is an extension-origin
 * page, so interpolating scraped card data (names, set codes, collector
 * numbers) into markup would let a crafted card name run script with the
 * extension's own privileges.
 */
function buildCardRow(c: CardEntry): HTMLElement {
  const div = document.createElement("div");
  div.className = "card-item";

  const info = document.createElement("div");
  info.className = "card-info";

  const name = document.createElement("div");
  name.className = "card-name";
  name.textContent = c.name;
  info.appendChild(name);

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
  } else if (c.manaPoolPrice === undefined || c.priceStale) {
    price.className = "card-price loading";
    price.textContent = "loading price…";
  } else {
    price.className = "card-price";
    price.textContent = "price unavailable";
  }
  info.appendChild(price);
  div.appendChild(info);

  const qty = document.createElement("div");
  qty.className = "qty-controls";
  qty.appendChild(makeActionButton("qty-btn", "dec", "-", c.id));
  const qtyValue = document.createElement("span");
  qtyValue.className = "qty-value";
  qtyValue.textContent = String(c.quantity);
  qty.appendChild(qtyValue);
  qty.appendChild(makeActionButton("qty-btn", "inc", "+", c.id));
  div.appendChild(qty);

  div.appendChild(makeActionButton("delete-btn", "delete", "×", c.id));
  return div;
}

function makeActionButton(className: string, action: string, label: string, id: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.className = className;
  btn.dataset.action = action;
  btn.dataset.id = id;
  btn.textContent = label;
  return btn;
}

// Event delegation for card actions
cardList.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const btn = target.closest("[data-action]") as HTMLElement | null;
  if (!btn) return;

  const action = btn.dataset.action;
  const id = btn.dataset.id!;

  // Relative, not absolute — see storage.adjustQuantity.
  if (action === "inc") {
    sendMessage({ type: "ADJUST_QUANTITY", id, delta: 1 });
  } else if (action === "dec") {
    sendMessage({ type: "ADJUST_QUANTITY", id, delta: -1 });
  } else if (action === "delete") {
    sendMessage({ type: "REMOVE_CARD", id });
  }
});

const tabs = api.tabs;

document.getElementById("btn-tcgplayer")!.addEventListener("click", () => {
  if (cards.length === 0) return;
  const text = formatTcgPlayerEntry(cards);
  navigator.clipboard.writeText(text)
    .then(() => showToast("Card list copied — paste into TCGPlayer Mass Entry"))
    .catch(() => showToast("Opened TCGPlayer Mass Entry"));
  tabs.create({ url: tcgplayerMassEntryUrl() });
});

document.getElementById("btn-clear")!.addEventListener("click", () => {
  if (cards.length === 0) return;
  sendMessage({ type: "CLEAR_CARDS" });
});

document.getElementById("btn-copy-text")!.addEventListener("click", () => {
  if (cards.length === 0) return;
  const text = formatMassEntry(cards);
  navigator.clipboard.writeText(text)
    .then(() => showToast("Copied to clipboard"))
    .catch(() => showToast("Copy failed"));
});

function downloadText(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  // Firefox ignores clicks on anchors that are not in the document, and revoking
  // the object URL in the same tick can cancel an in-flight download — so attach
  // the anchor, click it, and revoke on the next turn of the event loop.
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 0);
}

function buildExportMenu() {
  exportMenu.innerHTML = "";
  for (const fmt of EXPORT_FORMATS) {
    const btn = document.createElement("button");
    btn.className = "export-option";
    btn.textContent = fmt.label;
    btn.dataset.format = fmt.id;
    btn.setAttribute("role", "menuitem");
    exportMenu.appendChild(btn);
  }
  const pdfBtn = document.createElement("button");
  pdfBtn.className = "export-option";
  pdfBtn.textContent = "Print and Play (.pdf)";
  pdfBtn.dataset.format = "pdf";
  pdfBtn.setAttribute("role", "menuitem");
  exportMenu.appendChild(pdfBtn);
}
buildExportMenu();

function closeExportMenu() {
  exportMenu.classList.remove("show");
  exportBtn.setAttribute("aria-expanded", "false");
}

exportBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const isOpen = exportMenu.classList.toggle("show");
  exportBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
});

document.addEventListener("click", (e) => {
  const target = e.target as Node;
  // `contains` rather than identity: clicking a child of the export button
  // (e.g. the ▾ glyph if it is ever wrapped) must not close the menu the same
  // click just opened, which would leave aria-expanded out of sync.
  if (!exportMenu.contains(target) && !exportBtn.contains(target)) {
    closeExportMenu();
  }
});

exportMenu.addEventListener("click", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>("[data-format]");
  if (!target) return;
  const id = target.dataset.format!;
  closeExportMenu();

  if (cards.length === 0) {
    showToast("List is empty");
    return;
  }

  if (id === "pdf") {
    const url = runtime.getURL("print/print.html");
    tabs.create({ url });
    return;
  }

  const fmt = EXPORT_FORMATS.find((f) => f.id === id);
  if (!fmt) return;
  downloadText(fmt.filename, fmt.mimeType, fmt.format(cards));
  showToast(`Exported ${fmt.label}`);
});

// Load cards
sendMessage<{ cards?: CardEntry[] }>({ type: "GET_CARDS" }).then((response) => {
  if (response?.cards) {
    cards = response.cards;
    render();
  }
});

// Listen for updates
runtime.onMessage.addListener((msg) => {
  if (msg.type === "CARDS_UPDATED") {
    cards = msg.cards;
    render();
  }
});
