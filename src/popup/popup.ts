import { CardEntry, formatMassEntry } from "../shared/types";
import { tcgplayerMassEntryUrl } from "../shared/tcgplayer";
import { EXPORT_FORMATS } from "../shared/exportFormats";

let cards: CardEntry[] = [];

const cardList = document.getElementById("card-list")!;
const emptyState = document.getElementById("empty-state")!;
const cardCount = document.getElementById("card-count")!;
const toast = document.getElementById("toast")!;
const exportBtn = document.getElementById("btn-export")!;
const exportMenu = document.getElementById("export-menu")!;

function showToast(msg: string) {
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 1800);
}

function escapeHtml(s: string): string {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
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
    const div = document.createElement("div");
    div.className = "card-item";
    div.innerHTML = `
      <div class="card-info">
        <div class="card-name">${escapeHtml(c.name)}</div>
        <div class="card-meta">${c.set ? c.set.toUpperCase() : ""}${c.collectorNumber ? " #" + c.collectorNumber : ""} &middot; ${escapeHtml(c.addedFrom)}</div>
        ${c.manaPoolPrice != null ? `<div class="card-price">$${(c.manaPoolPrice * c.quantity).toFixed(2)}${c.manaPoolAvailable ? "" : " · out of stock"}</div>` : c.manaPoolPrice === undefined ? `<div class="card-price loading">loading price…</div>` : `<div class="card-price">price unavailable</div>`}
      </div>
      <div class="qty-controls">
        <button class="qty-btn" data-action="dec" data-id="${c.id}">-</button>
        <span class="qty-value">${c.quantity}</span>
        <button class="qty-btn" data-action="inc" data-id="${c.id}">+</button>
      </div>
      <button class="delete-btn" data-action="delete" data-id="${c.id}">&times;</button>
    `;
    cardList.appendChild(div);
  }
}

// Event delegation for card actions
cardList.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const btn = target.closest("[data-action]") as HTMLElement | null;
  if (!btn) return;

  const action = btn.dataset.action;
  const id = btn.dataset.id!;

  if (action === "inc") {
    const card = cards.find((c) => c.id === id);
    if (card) {
      (typeof browser !== "undefined" ? browser.runtime : chrome.runtime).sendMessage({ type: "UPDATE_QUANTITY", id, quantity: card.quantity + 1 });
    }
  } else if (action === "dec") {
    const card = cards.find((c) => c.id === id);
    if (card) {
      (typeof browser !== "undefined" ? browser.runtime : chrome.runtime).sendMessage({ type: "UPDATE_QUANTITY", id, quantity: card.quantity - 1 });
    }
  } else if (action === "delete") {
    (typeof browser !== "undefined" ? browser.runtime : chrome.runtime).sendMessage({ type: "REMOVE_CARD", id });
  }
});

const runtime = typeof browser !== "undefined" ? browser.runtime : chrome.runtime;
const tabs = typeof browser !== "undefined" ? browser.tabs : chrome.tabs;

document.getElementById("btn-tcgplayer")!.addEventListener("click", () => {
  if (cards.length === 0) return;
  const text = formatMassEntry(cards);
  navigator.clipboard.writeText(text)
    .then(() => showToast("Card list copied — paste into TCGPlayer Mass Entry"))
    .catch(() => showToast("Opened TCGPlayer Mass Entry"));
  tabs.create({ url: tcgplayerMassEntryUrl() });
});

document.getElementById("btn-clear")!.addEventListener("click", () => {
  if (cards.length === 0) return;
  (typeof browser !== "undefined" ? browser.runtime : chrome.runtime).sendMessage({ type: "CLEAR_CARDS" });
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
  a.click();
  URL.revokeObjectURL(url);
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
  if (!exportMenu.contains(e.target as Node) && e.target !== exportBtn) {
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
(typeof browser !== "undefined" ? browser.runtime : chrome.runtime).sendMessage({ type: "GET_CARDS" }, (response) => {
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
