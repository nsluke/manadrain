import { CardEntry, formatMassEntry, formatTcgPlayerEntry, describePrinting } from "../shared/types";
import { tcgplayerMassEntryLink, tcgplayerSearchUrl } from "../shared/tcgplayer";
import { manapoolMassEntryLink } from "../shared/manapool-entry";
import { saveMassEntryHandoff } from "../shared/storage";
import { EXPORT_FORMATS } from "../shared/exportFormats";
import { runtime, sendMessage, createTab } from "../shared/browser-api";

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

type ToastKind = "success" | "info" | "error";
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(msg: string, kind: ToastKind = "success", duration = 1800) {
  toast.textContent = msg;
  toast.className = `toast ${kind} show`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), duration);
}

function render() {
  const totalQty = cards.reduce((s, c) => s + c.quantity, 0);
  const totalPrice = cards.reduce((s, c) => {
    if (c.manaPoolPrice != null) return s + c.manaPoolPrice * c.quantity;
    return s;
  }, 0);
  const priceStr = totalPrice > 0 ? ` | ~$${totalPrice.toFixed(2)}` : "";
  cardCount.textContent = `${totalQty} card${totalQty !== 1 ? "s" : ""}${priceStr}`;

  // Keep the scroll position across re-renders: every +/- click rebuilds the
  // rows, and jumping back to the top each time made long lists unusable.
  const scrollTop = cardList.scrollTop;
  cardList.querySelectorAll(".card-item").forEach((i) => i.remove());

  emptyState.style.display = cards.length === 0 ? "block" : "none";
  for (const c of cards) {
    cardList.appendChild(buildCardRow(c));
  }
  cardList.scrollTop = scrollTop;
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

  const name = document.createElement("a");
  name.className = "card-name";
  name.href = tcgplayerSearchUrl(c.name);
  name.target = "_blank";
  name.rel = "noopener noreferrer";
  name.title = `Find ${c.name} on TCGPlayer`;
  name.textContent = c.name;
  info.appendChild(name);

  const meta = document.createElement("div");
  meta.className = "card-meta";
  meta.textContent = describePrinting(c);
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

  const foil = makeActionButton(
    `foil-btn${c.foil ? " active" : ""}${c.foilOnly ? " foil-only" : ""}`,
    "foil",
    "Foil",
    c.id,
    c.foilOnly ? `${c.name} is only available in foil` : `Foil ${c.name}`,
  );
  foil.setAttribute("aria-pressed", String(!!c.foil));
  div.appendChild(foil);

  const qty = document.createElement("div");
  qty.className = "qty-controls";
  qty.appendChild(makeActionButton("qty-btn", "dec", "\u2212", c.id, `One fewer ${c.name}`));
  const qtyValue = document.createElement("span");
  qtyValue.className = "qty-value";
  qtyValue.textContent = String(c.quantity);
  qty.appendChild(qtyValue);
  qty.appendChild(makeActionButton("qty-btn", "inc", "+", c.id, `One more ${c.name}`));
  div.appendChild(qty);

  div.appendChild(makeActionButton("delete-btn", "delete", "\u00d7", c.id, `Remove ${c.name}`));
  return div;
}

function makeActionButton(className: string, action: string, label: string, id: string, description: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.dataset.action = action;
  btn.dataset.id = id;
  btn.title = description;
  btn.setAttribute("aria-label", description);
  btn.textContent = label;
  return btn;
}

/** Counts list broadcasts received, so an answer can tell whether it has been overtaken. */
let broadcastsSeen = 0;

/**
 * Send a mutation and render the list the background answers with, unless a
 * broadcast (which is at least as new) arrived while it was in flight.
 */
function mutate(message: unknown) {
  const sentAt = broadcastsSeen;
  sendMessage<{ cards?: CardEntry[] }>(message).then((response) => {
    if (response && Array.isArray(response.cards) && sentAt === broadcastsSeen) {
      cards = response.cards;
      render();
    }
  });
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
    mutate({ type: "ADJUST_QUANTITY", id, delta: 1 });
  } else if (action === "dec") {
    mutate({ type: "ADJUST_QUANTITY", id, delta: -1 });
  } else if (action === "foil") {
    const card = cards.find((c) => c.id === id);
    if (card?.foilOnly) {
      showToast(`${card.name} is only available in foil`, "info");
      return;
    }
    mutate({ type: "TOGGLE_FOIL", id });
  } else if (action === "delete") {
    mutate({ type: "REMOVE_CARD", id });
  }
});

/** Resolve after `promise` settles or `ms` elapses, whichever is first. */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    setTimeout(done, ms);
    promise.then(done, done);
  });
}

function copyText(text: string): Promise<boolean> {
  try {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

required("btn-tcgplayer").addEventListener("click", async () => {
  if (cards.length === 0) {
    showToast("Your list is empty", "info");
    return;
  }
  const link = tcgplayerMassEntryLink(cards);

  // Opening a tab closes this popup, and a clipboard write still in flight
  // dies with it — so finish the copy first.
  let copied = false;
  await settleWithin(copyText(formatTcgPlayerEntry(cards)).then((ok) => (copied = ok)), 500);

  if (!link.prefilled) {
    // Too long to travel in the link: the user has to paste it, so make sure
    // they get to read that before the popup goes away.
    if (copied) showToast("List copied. Paste it into TCGPlayer Mass Entry.", "success", 2500);
    else showToast("Could not copy the list. Use Copy as Text.", "error", 2500);
    await new Promise((r) => setTimeout(r, 1400));
  }
  createTab(link.url);
});

required("btn-copy").addEventListener("click", async () => {
  if (cards.length === 0) {
    showToast("Your list is empty", "info");
    return;
  }
  if (await copyText(formatMassEntry(cards))) showToast("Copied for Mana Pool");
  else showToast("Copy failed", "error");
});

required("btn-open").addEventListener("click", async () => {
  if (cards.length === 0) {
    showToast("Your list is empty", "info");
    return;
  }
  const link = manapoolMassEntryLink(cards);
  if (!link.prefilled) {
    // Too long for a link. Leave the list for the Mana Pool page to pick up,
    // and put it on the clipboard as well in case that does not happen.
    const text = formatMassEntry(cards);
    await saveMassEntryHandoff(text);
    await settleWithin(copyText(text), 500);
  }
  createTab(link.url);
});

required("btn-clear").addEventListener("click", () => {
  if (cards.length === 0) return;
  mutate({ type: "CLEAR_CARDS" });
});

required("btn-copy-text").addEventListener("click", async () => {
  if (cards.length === 0) {
    showToast("Your list is empty", "info");
    return;
  }
  if (await copyText(formatMassEntry(cards))) showToast("Copied to clipboard");
  else showToast("Copy failed", "error");
});

function downloadText(filename: string, mimeType: string, content: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  // Firefox ignores clicks on anchors that are not in the document, and revoking
  // the object URL too early can cancel an in-flight download — so attach the
  // anchor, click it, and revoke well after the browser has picked the blob up.
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 10_000);
}

function buildExportMenu() {
  exportMenu.replaceChildren();
  const option = (id: string, label: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "export-option";
    btn.textContent = label;
    btn.dataset.format = id;
    btn.setAttribute("role", "menuitem");
    exportMenu.appendChild(btn);
  };
  for (const fmt of EXPORT_FORMATS) option(fmt.id, fmt.label);
  option("pdf", "Print and Play (.pdf)");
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
  // (the caret) must not close the menu the same click just opened, which
  // would leave aria-expanded out of sync.
  if (!exportMenu.contains(target) && !exportBtn.contains(target)) {
    closeExportMenu();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && exportMenu.classList.contains("show")) {
    // Close the menu, not the whole popup.
    e.preventDefault();
    closeExportMenu();
    exportBtn.focus();
  }
});

exportMenu.addEventListener("click", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>("[data-format]");
  if (!target) return;
  const id = target.dataset.format!;
  closeExportMenu();

  if (cards.length === 0) {
    showToast("Your list is empty", "info");
    return;
  }

  if (id === "pdf") {
    createTab(runtime.getURL("print/print.html"));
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
runtime.onMessage.addListener((msg: any) => {
  if (msg?.type === "CARDS_UPDATED" && Array.isArray(msg.cards)) {
    broadcastsSeen++;
    cards = msg.cards;
    render();
  }
});
