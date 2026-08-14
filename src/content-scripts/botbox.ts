import { initOverlay, addCardFromSite } from "./overlay";
import { markAdded, clearMark, isRecentlyAdded, CHECKMARK_DURATION } from "../shared/checkmark-state";

const SOURCE = "botbox.dev";
const BTN_ATTR = "data-mana-pool-btn";

/**
 * Identify a card by its stamped data, not by its position in the grid.
 * Opening a new pack replaces the contents of every `.card` slot, so an
 * index-based key made slot 3's checkmark appear on whatever card landed in
 * slot 3 next. Returns null when the MAIN-world bridge has not stamped the
 * element yet \u2014 better no checkmark than a shared key that lights up the grid.
 */
function cardKey(cardDiv: HTMLElement): string | null {
  const name = cardDiv.getAttribute("data-mp-name");
  if (!name) return null;
  const set = cardDiv.getAttribute("data-mp-set") || "";
  const number = cardDiv.getAttribute("data-mp-number") || "";
  return `${name}|${set}|${number}`;
}

function createAddButton(cardDiv: HTMLElement, onClick: () => void): HTMLElement {
  const initialKey = cardKey(cardDiv);
  const isRecent = initialKey != null && isRecentlyAdded(initialKey);

  const btn = document.createElement("button");
  btn.textContent = isRecent ? "\u2713" : "+";
  btn.title = "Add to ManaDrain Shopping List";
  btn.setAttribute("style", `
    position: absolute;
    top: 4px;
    right: 4px;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: ${isRecent ? "linear-gradient(180deg, #c9a84c, #9e7b2f)" : "linear-gradient(135deg, #b8942e, #d4af37)"};
    border: 2px solid ${isRecent ? "#d4af37" : "#c9a84c"};
    color: #1a1410;
    font-size: 16px;
    font-weight: 700;
    cursor: pointer;
    z-index: 10000;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
    box-shadow: 0 2px 8px rgba(184, 148, 46, 0.4);
    transition: transform 0.12s;
    padding: 0;
    font-family: -apple-system, system-ui, sans-serif;
  `);
  btn.addEventListener("mouseenter", () => {
    btn.style.transform = "scale(1.15)";
  });
  btn.addEventListener("mouseleave", () => {
    btn.style.transform = "scale(1)";
  });
  function showCheck(key: string | null) {
    btn.textContent = "\u2713";
    btn.style.background = "linear-gradient(180deg, #c9a84c, #9e7b2f)";
    btn.style.borderColor = "#d4af37";
    setTimeout(() => {
      if (key) clearMark(key);
      btn.textContent = "+";
      btn.style.background = "linear-gradient(135deg, #b8942e, #d4af37)";
      btn.style.borderColor = "#c9a84c";
    }, CHECKMARK_DURATION);
  }

  // A button rebuilt in the checked state needs its own reset timer: the timer
  // belonging to the button it replaced fires against a detached node.
  if (isRecent) showCheck(initialKey);

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
    // Re-read the key at click time \u2014 the bridge may have stamped the element
    // after this button was created.
    const key = cardKey(cardDiv);
    if (key) markAdded(key);
    showCheck(key);
  });
  return btn;
}

/**
 * Attach "+" buttons to card elements in the DOM.
 * Card data (name, set, collector number) is stamped as data attributes
 * by the MAIN-world bridge script reading from currentPack.
 */
function attachButtons() {
  const cardDivs = document.querySelectorAll<HTMLElement>('.card');

  for (const cardDiv of cardDivs) {
    // Skip if our button is still present in the DOM
    if (cardDiv.querySelector(`[${BTN_ATTR}]`)) continue;

    const computed = window.getComputedStyle(cardDiv);
    if (computed.position === "static") {
      cardDiv.style.position = "relative";
    }

    // Read data attributes at click time — the bridge keeps them current
    const btn = createAddButton(cardDiv, () => {
      const name = cardDiv.getAttribute("data-mp-name");
      const set = cardDiv.getAttribute("data-mp-set") || undefined;
      const collectorNumber = cardDiv.getAttribute("data-mp-number") || undefined;
      if (!name) return;
      addCardFromSite(name, set, collectorNumber, SOURCE);
    });
    btn.setAttribute(BTN_ATTR, "true");
    cardDiv.appendChild(btn);
  }
}

// Initialize
initOverlay();
attachButtons();

// Watch for DOM changes (BotBox loads cards dynamically after pack opening)
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

const observer = new MutationObserver((mutations) => {
  // Ignore mutations caused by our own buttons
  const isOurMutation = mutations.every((m) => {
    const target = m.target as HTMLElement;
    return target.hasAttribute?.(BTN_ATTR) || target.closest?.(`[${BTN_ATTR}]`);
  });
  if (isOurMutation) return;

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(attachButtons, 50);
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
});
