import { vi, expect } from "vitest";
import type { FakeEnv } from "./fake-extension-api";
import type { CardEntry } from "../shared/types";
import { settle } from "./dom";

export const BTN = "[data-mana-pool-btn]";

export function entry(over: Partial<CardEntry> = {}): CardEntry {
  return {
    id: "sol ring__c21__263",
    name: "Sol Ring",
    set: "c21",
    collectorNumber: "263",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 1,
    ...over,
  };
}

/**
 * Stand in for the service worker with a fixed list. Mutations answer with the
 * same list, which is what a content script sees when its request loses a race.
 */
export function serveList(env: FakeEnv, cards: CardEntry[]) {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") respond({ cards, overlayExpanded: false });
    else respond({ cards });
    return true;
  });
}

/** Import a content script against the current DOM and wait for its first scan. */
export async function loadContentScript(env: FakeEnv, load: () => Promise<unknown>, cards: CardEntry[] = [], wait = 150) {
  serveList(env, cards);
  await load();
  await vi.waitFor(() => expect(env.sent.some((m) => m.type === "GET_CARDS")).toBe(true));
  await settle(wait);
}

export function buttons(scope: ParentNode = document): HTMLButtonElement[] {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>(BTN));
}

export function identities(scope: ParentNode = document): string[] {
  return buttons(scope).map((b) =>
    [b.getAttribute("data-mp-name"), b.getAttribute("data-mp-set"), b.getAttribute("data-mp-number")]
      .filter((part) => part != null)
      .join("|"),
  );
}

export function setUrl(url: string) {
  (window as any).happyDOM.setURL(url);
}
