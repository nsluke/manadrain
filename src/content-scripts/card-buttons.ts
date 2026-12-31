import { addCardFromSite, getCards, removeCardById, onCardsUpdated } from "./overlay";
import { CardEntry, makeCardId } from "../shared/types";

/**
 * The add/remove button every supported site puts on its cards.
 *
 * One implementation instead of a hand-rolled copy per site: the four copies
 * had drifted apart (two toggled, two only ever added; each had its own idea of
 * where the button went and when it was visible), and every one of them styled
 * the button with a long inline `style` attribute that the host page's own CSS
 * could still reach into.
 *
 * Appearance lives in `page.css`, which the manifest injects as an extension
 * stylesheet. Nothing here sets visual styles, and visibility on hover is plain
 * CSS, so there are no per-element hover listeners to leak or double-bind.
 */

export const BTN_ATTR = "data-mana-pool-btn";
/** Marks an ancestor whose hover reveals the buttons inside it (see page.css). */
const SCOPE_ATTR = "data-mana-pool-scope";

export type ButtonVariant = "corner" | "row" | "inline";

export interface CardIdentity {
  name: string;
  set?: string;
  collectorNumber?: string;
}

export interface ButtonPlacement {
  /**
   * `corner` sits on top of a card image. `row` sits at the right-hand end of
   * a list row or table cell. `inline` follows a link in running text.
   * The first two are positioned inside their host and take up no room;
   * `inline` is inserted after its host.
   */
  variant?: ButtonVariant;
  corner?: "top-right" | "top-left";
  /** Keep the button visible without hover (a card's own detail page). */
  alwaysVisible?: boolean;
  /**
   * Reveal the button while this ancestor is hovered, rather than only its
   * immediate host. For tiles where the site covers the image with its own
   * click target, so the pointer is never "over" the element the button sits in.
   */
  hoverScope?: HTMLElement;
  /**
   * Stacking order inside the host. Only needed where the site layers its own
   * elements over the card image; keep it as low as will work so the button
   * never floats above the site's menus and sticky headers.
   */
  zIndex?: number;
}

interface ButtonState {
  card: CardIdentity;
  source: string;
}

/** Buttons this script created. Anything else carrying BTN_ATTR is an impostor. */
const owned = new WeakMap<Element, ButtonState>();
/** The button belonging to each host element (card container or text link). */
const byHost = new WeakMap<Element, HTMLButtonElement>();

function normalizeName(name: string): string {
  return name.toLowerCase().trim();
}

/**
 * The list entries a button stands for.
 *
 * A button that knows its printing matches that printing exactly. A button that
 * only knows a name (EDHREC recommends cards, not printings) stands for every
 * entry with that name — otherwise a card added from Scryfall would still show
 * "+" on EDHREC, and clicking it would add the same card a second time.
 */
function entriesFor(card: CardIdentity): CardEntry[] {
  const cards = getCards();
  if (card.set || card.collectorNumber) {
    const id = makeCardId(card.name, card.set, card.collectorNumber);
    return cards.filter((c) => c.id === id);
  }
  const name = normalizeName(card.name);
  return cards.filter((c) => normalizeName(c.name) === name);
}

function setAttr(el: Element, name: string, value: string | undefined) {
  if (value === undefined) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

/**
 * Reflect list membership on a button. Every write is skipped when nothing
 * changed: the sites are watched with a MutationObserver, and an unconditional
 * `textContent =` here would retrigger it forever.
 */
function paint(btn: HTMLButtonElement, selected: boolean) {
  const state = owned.get(btn);
  if (!state) return;
  const glyph = selected ? "\u2713" : "+";
  if (btn.textContent !== glyph) btn.textContent = glyph;
  const label = selected
    ? `Remove ${state.card.name} from your ManaDrain list`
    : `Add ${state.card.name} to your ManaDrain list`;
  setAttr(btn, "data-selected", String(selected));
  setAttr(btn, "aria-pressed", String(selected));
  setAttr(btn, "aria-label", label);
  setAttr(btn, "title", label);
}

function describe(btn: HTMLButtonElement, card: CardIdentity) {
  setAttr(btn, "data-mp-name", card.name);
  setAttr(btn, "data-mp-set", card.set || undefined);
  setAttr(btn, "data-mp-number", card.collectorNumber || undefined);
}

function sameCard(a: CardIdentity, b: CardIdentity): boolean {
  return a.name === b.name && (a.set || "") === (b.set || "") && (a.collectorNumber || "") === (b.collectorNumber || "");
}

/** Events the host page must never see when they happen on our button. */
const SWALLOWED_EVENTS = ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "touchstart", "touchend"];

function build(card: CardIdentity, source: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute(BTN_ATTR, "true");
  owned.set(btn, { card, source });
  describe(btn, card);

  btn.addEventListener("click", (e) => {
    // The button usually sits inside the card's own link.
    e.preventDefault();
    e.stopPropagation();
    const state = owned.get(btn);
    if (!state) return;

    const existing = entriesFor(state.card);
    if (existing.length > 0) {
      for (const entry of existing) removeCardById(entry.id);
      paint(btn, false);
    } else {
      addCardFromSite(state.card.name, state.card.set, state.card.collectorNumber, state.source);
      paint(btn, true);
    }
  });
  for (const type of SWALLOWED_EVENTS) {
    btn.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }
  return btn;
}

function isAttached(btn: HTMLButtonElement, host: Element, variant: ButtonVariant): boolean {
  return variant === "inline" ? btn.isConnected && host.nextElementSibling === btn : btn.parentElement === host;
}

/**
 * Remove buttons that look like ours but are not. A framework that mounts a
 * component by recompiling the live DOM carries our button into its own render
 * output as a copy without listeners, leaving a "+" that does nothing.
 */
function removeImpostors(host: Element, variant: ButtonVariant) {
  const candidates = variant === "inline" ? [host.nextElementSibling] : Array.from(host.children);
  for (const el of candidates) {
    if (el && el.hasAttribute(BTN_ATTR) && !owned.has(el)) el.remove();
  }
}

/**
 * Make sure `host` carries exactly one live button for `card`. Safe to call on
 * every scan: an existing button is kept (and re-pointed if a single-page app
 * reused the element for a different card) rather than rebuilt.
 */
export function ensureCardButton(
  host: HTMLElement,
  card: CardIdentity,
  source: string,
  placement: ButtonPlacement = {},
): HTMLButtonElement {
  const variant = placement.variant ?? "corner";
  removeImpostors(host, variant);

  let btn = byHost.get(host);
  if (btn && isAttached(btn, host, variant)) {
    const state = owned.get(btn)!;
    if (!sameCard(state.card, card)) {
      state.card = card;
      describe(btn, card);
    }
  } else {
    btn = build(card, source);
    byHost.set(host, btn);
    if (variant === "inline") {
      host.insertAdjacentElement("afterend", btn);
    } else {
      // The button is absolutely positioned against its host.
      if (window.getComputedStyle(host).position === "static") host.style.position = "relative";
      host.appendChild(btn);
    }
  }

  setAttr(btn, "data-mp-variant", variant);
  setAttr(btn, "data-mp-corner", placement.corner === "top-left" ? "top-left" : undefined);
  setAttr(btn, "data-mp-always", placement.alwaysVisible ? "true" : undefined);
  if (placement.hoverScope) setAttr(placement.hoverScope, SCOPE_ATTR, "true");
  const z = placement.zIndex != null ? String(placement.zIndex) : "";
  if (btn.style.getPropertyValue("z-index") !== z) {
    if (z) btn.style.setProperty("z-index", z, "important");
    else btn.style.removeProperty("z-index");
  }
  paint(btn, entriesFor(card).length > 0);
  return btn;
}

/** Re-sync every button on the page with the current list. */
export function syncCardButtons() {
  for (const el of document.querySelectorAll<HTMLButtonElement>(`[${BTN_ATTR}]`)) {
    const state = owned.get(el);
    if (state) paint(el, entriesFor(state.card).length > 0);
  }
}

onCardsUpdated(syncCardButtons);

export interface WatchOptions {
  /**
   * Resolves once the page's own framework has finished taking over its
   * server-rendered markup. Sites built on React or Svelte compare the DOM to
   * what they expect during that step; a button inserted before it finishes is
   * a mismatch, and React responds by throwing away and re-rendering the page.
   */
  ready?: Promise<void>;
  /** Minimum milliseconds between scans while the page keeps changing. */
  delay?: number;
}

/**
 * Attributes whose change can alter which card an element shows without any
 * node being added: a single-page app re-pointing a reused tile, a lazy image
 * getting its source, BotBox (or the bridge) describing a pack slot.
 */
const WATCHED_ATTRIBUTES = ["href", "src", "data-card-name", "data-manapool-url", "data-mp-name"];

/** Whether a mutation happened inside one of our own buttons. */
function isOwnMutation(record: MutationRecord): boolean {
  const target = record.target;
  const el = target instanceof Element ? target : target.parentElement;
  return el != null && el.closest(`[${BTN_ATTR}]`) != null;
}

/**
 * Run `scan` once the page is ready and again whenever its DOM changes.
 * Scans are throttled: these sites mutate constantly (ads, carousels,
 * counters), and each scan walks every card on the page.
 */
export function watchPage(scan: () => void, options: WatchOptions = {}): void {
  const delay = options.delay ?? 100;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    timer = null;
    try {
      scan();
    } catch (err) {
      // A site redesign must not take the whole content script down with it.
      console.warn("ManaDrain: could not scan this page for cards", err);
    }
  };

  const start = () => {
    run();
    const observer = new MutationObserver((records) => {
      if (timer != null) return;
      // Painting a button is itself a mutation; reacting to it would loop.
      if (records.every(isOwnMutation)) return;
      timer = setTimeout(run, delay);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES,
    });
  };

  if (options.ready) options.ready.then(start, start);
  else start();
}

/** Resolves after the window's `load` event (immediately if already fired). */
export function pageLoaded(): Promise<void> {
  return new Promise((resolve) => {
    if (document.readyState === "complete") resolve();
    else window.addEventListener("load", () => resolve(), { once: true });
  });
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
