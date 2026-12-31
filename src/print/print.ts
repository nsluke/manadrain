import type { CardEntry } from "../shared/types";
import { loadCards } from "../shared/storage";

const CARDS_PER_SHEET = 9;

function imageUrlFor(card: CardEntry): string {
  // The background resolves a direct CDN URL when it prices a card; asking for
  // the print-sized rendition of that is one request instead of an API
  // redirect per copy.
  if (card.imageUrl && card.imageUrl.includes("/normal/")) {
    return card.imageUrl.replace("/normal/", "/large/");
  }
  if (card.set && card.collectorNumber) {
    return `https://api.scryfall.com/cards/${encodeURIComponent(card.set.toLowerCase())}/${encodeURIComponent(card.collectorNumber)}?format=image&version=large`;
  }
  return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(card.name)}&format=image&version=large`;
}

function expandByQuantity(cards: CardEntry[]): CardEntry[] {
  const expanded: CardEntry[] = [];
  for (const c of cards) {
    const qty = Math.max(1, c.quantity || 1);
    for (let i = 0; i < qty; i++) expanded.push(c);
  }
  return expanded;
}

/** How many card images to request from Scryfall at once. */
const IMAGE_CONCURRENCY = 6;

interface PendingImage {
  img: HTMLImageElement;
  url: string;
}

/**
 * Load images a few at a time and resolve once every one has settled, so the
 * print dialog is only offered when the sheet is actually complete.
 */
function loadImages(queue: PendingImage[], onProgress: (done: number, total: number) => void): Promise<void> {
  const total = queue.length;
  let done = 0;
  let next = 0;

  function loadOne(): Promise<void> {
    const index = next++;
    if (index >= total) return Promise.resolve();
    const { img, url } = queue[index];
    return new Promise<void>((resolve) => {
      const finish = () => {
        done++;
        onProgress(done, total);
        resolve();
      };
      img.addEventListener("load", finish, { once: true });
      img.addEventListener("error", finish, { once: true });
      img.src = url;
    }).then(loadOne);
  }

  return Promise.all(
    Array.from({ length: Math.min(IMAGE_CONCURRENCY, total) }, loadOne),
  ).then(() => undefined);
}

function renderSheets(cards: CardEntry[], showCutLines: boolean, pending: PendingImage[]) {
  const sheets = document.getElementById("sheets")!;
  sheets.replaceChildren();
  const expanded = expandByQuantity(cards);

  if (expanded.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No cards in your list. Add some from Scryfall, EDHREC, BotBox or Mana Pool first.";
    sheets.appendChild(empty);
    document.getElementById("page-info")!.textContent = "0 cards";
    return 0;
  }

  const sheetCount = Math.ceil(expanded.length / CARDS_PER_SHEET);

  for (let s = 0; s < sheetCount; s++) {
    const sheet = document.createElement("div");
    sheet.className = "sheet" + (showCutLines ? " show-cut-lines" : "");

    for (let i = 0; i < CARDS_PER_SHEET; i++) {
      const card = expanded[s * CARDS_PER_SHEET + i];
      const slot = document.createElement("div");
      slot.className = "card-slot";
      if (card) {
        const img = document.createElement("img");
        img.alt = card.name;
        img.loading = "eager";
        const placeholder = document.createElement("div");
        placeholder.className = "placeholder";
        placeholder.textContent = card.name;
        slot.appendChild(placeholder);
        slot.appendChild(img);
        img.addEventListener("load", () => placeholder.remove());
        img.addEventListener("error", () => {
          placeholder.textContent = `Image unavailable\n${card.name}`;
        });
        // Queued rather than assigned: a 100-card list would otherwise fire 300
        // simultaneous requests, and Scryfall's rate limiter answers most of
        // them with an error, leaving the sheet full of "Image unavailable".
        pending.push({ img, url: imageUrlFor(card) });
      }
      sheet.appendChild(slot);
    }
    sheets.appendChild(sheet);
  }

  return expanded.length;
}

(async () => {
  const data = await loadCards();
  const cards = data.cards;
  const cutLinesToggle = document.getElementById("toggle-cut-lines") as HTMLInputElement;
  const pageInfo = document.getElementById("page-info")!;
  const printBtn = document.getElementById("btn-print") as HTMLButtonElement;

  const pending: PendingImage[] = [];
  const total = renderSheets(cards, cutLinesToggle.checked, pending);
  const sheetCount = Math.ceil(total / CARDS_PER_SHEET);
  const summary = total === 0
    ? "0 cards"
    : `${total} card${total === 1 ? "" : "s"} · ${sheetCount} page${sheetCount === 1 ? "" : "s"}`;

  cutLinesToggle.addEventListener("change", () => {
    document.querySelectorAll(".sheet").forEach((el) => {
      el.classList.toggle("show-cut-lines", cutLinesToggle.checked);
    });
  });

  printBtn.addEventListener("click", () => window.print());

  if (pending.length === 0) {
    pageInfo.textContent = summary;
    return;
  }

  // Printing before the images arrive produces a sheet of blank slots, so the
  // button stays disabled until every request has settled.
  printBtn.disabled = true;
  await loadImages(pending, (done, count) => {
    pageInfo.textContent = `${summary} · loading images ${done}/${count}`;
  });
  pageInfo.textContent = summary;
  printBtn.disabled = false;
})();
