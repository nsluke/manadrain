import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { until, By } from "selenium-webdriver";
import { launchFirefox, buildXpi, type FirefoxFixture } from "./firefox-harness";
import { PIXEL, scryfallDetailPage, edhrecPage } from "./harness";

/**
 * Real-Firefox coverage.
 *
 * Scope note: geckodriver refuses to navigate to `moz-extension://` URLs, so
 * the popup and print pages cannot be driven here. Everything reachable from a
 * content page IS covered, which includes the path that actually broke on
 * Firefox: content script -> background script -> storage -> broadcast ->
 * overlay re-render, all through the promise/callback API shim. The popup's
 * behaviour under Firefox's API shape is covered by the dual-shape unit tests
 * in src/shared/browser-api.test.ts and src/service-worker.test.ts.
 */

let ff: FirefoxFixture;

beforeAll(async () => {
  buildXpi();
  ff = await launchFirefox();
}, 180_000);

afterAll(async () => {
  await ff?.close();
});

async function poll<T>(script: string, ok: (v: T) => boolean, timeout = 20_000): Promise<T> {
  const started = Date.now();
  let last: T = undefined as any;
  for (;;) {
    last = (await ff.driver.executeScript(script)) as T;
    if (ok(last)) return last;
    if (Date.now() - started > timeout) throw new Error(`timed out; last: ${JSON.stringify(last)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Read the overlay's shadow DOM, which lives in the content page. */
const CARD_NAMES = `
  const host = document.getElementById('mana-pool-shopping-overlay');
  if (!host || !host.shadowRoot) return null;
  return [...host.shadowRoot.querySelectorAll('.card-name')].map(e => e.textContent);
`;

const shadowClick = (selector: string) => `
  const host = document.getElementById('mana-pool-shopping-overlay');
  const el = host.shadowRoot.querySelector(${JSON.stringify(selector)});
  if (el) el.click();
  return !!el;
`;

let nav = 0;
async function openScryfall(html = scryfallDetailPage()) {
  ff.serve(html);
  // Unique URL per navigation so no response can be reused from cache.
  await ff.driver.get(`http://scryfall.com/card/c21/263/sol-ring?t=${++nav}`);
  await ff.driver.wait(until.elementLocated(By.css("#mana-pool-shopping-overlay")), 20_000);
  await poll<number>(`return document.querySelectorAll('[data-mana-pool-btn]').length;`, (n) => n > 0);
}

/** Empty the list through the overlay's own Clear button. */
async function clearViaOverlay() {
  const names = await ff.driver.executeScript(CARD_NAMES);
  if (Array.isArray(names) && names.length > 0) {
    await ff.driver.executeScript(shadowClick("#btn-clear"));
    await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 0);
  }
}

describe("firefox: content script injection", () => {
  it("injects the overlay on scryfall", async () => {
    await openScryfall();
    const present = await ff.driver.executeScript(
      `return !!document.getElementById('mana-pool-shopping-overlay');`,
    );
    expect(present).toBe(true);
  });

  it("injects on edhrec too", async () => {
    ff.serve(edhrecPage());
    await ff.driver.get("http://edhrec.com/commanders/x");
    await ff.driver.wait(until.elementLocated(By.css("#mana-pool-shopping-overlay")), 20_000);
    const buttons = await poll<number>(
      `return [...document.querySelectorAll('button')].filter(b => b.title === 'Add to ManaDrain Shopping List').length;`,
      (n) => n >= 2,
    );
    expect(buttons).toBeGreaterThanOrEqual(2);
  });

  it("does not inject on an unsupported origin", async () => {
    ff.serve("<html><body>nope</body></html>");
    await ff.driver.get("http://example.com/");
    expect(
      await ff.driver.executeScript(`return !!document.getElementById('mana-pool-shopping-overlay');`),
    ).toBe(false);
  });
});

describe("firefox: add round-trip through the background script", () => {
  it("adds a card and renders it in the overlay", async () => {
    // The regression this guards: on Firefox the shim used to throw before the
    // overlay could ever render, leaving the panel permanently empty.
    await openScryfall();
    await clearViaOverlay();

    await ff.driver.executeScript(`document.querySelector('[data-mana-pool-btn]').click();`);
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);
    expect(names).toEqual(["Sol Ring"]);
  });

  it("marks the page button as selected", async () => {
    const glyph = await poll<string>(
      `return document.querySelector('[data-mana-pool-btn]').textContent;`,
      (v) => v === "✓",
    );
    expect(glyph).toBe("✓");
  });

  it("increments quantity from the overlay", async () => {
    await ff.driver.executeScript(shadowClick('[data-action="inc"]'));
    const qty = await poll<string | null>(
      `const h=document.getElementById('mana-pool-shopping-overlay');
       const v=h.shadowRoot.querySelector('.qty-value');
       return v ? v.textContent : null;`,
      (v) => v === "2",
    );
    expect(qty).toBe("2");
  });

  it("persists across a page reload", async () => {
    await ff.driver.navigate().refresh();
    await ff.driver.wait(until.elementLocated(By.css("#mana-pool-shopping-overlay")), 20_000);
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);
    expect(names).toEqual(["Sol Ring"]);
  });

  it("removes the card from the overlay", async () => {
    await ff.driver.executeScript(shadowClick('[data-action="delete"]'));
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 0);
    expect(names).toEqual([]);
  });
});

describe("firefox: hostile card data", () => {
  it("renders a scripted card name as text, not markup", async () => {
    const payload = `Bolt"><img src=x onerror="window.__pwned=1"><span data-x="`;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    await openScryfall(
      `<!doctype html><html><head><title>${esc(payload)} · Set (C21) #263</title></head><body>
        <span class="card-text-card-name">${esc(payload)}</span>
        <div class="card-image-front"><img src="${PIXEL}" alt="card"></div>
      </body></html>`,
    );
    await clearViaOverlay();

    await ff.driver.executeScript(`document.querySelector('[data-mana-pool-btn]').click();`);
    const probe = await poll<any>(
      `const host = document.getElementById('mana-pool-shopping-overlay');
       if (!host || !host.shadowRoot) return null;
       const r = host.shadowRoot;
       const n = r.querySelector('.card-name');
       if (!n) return null;
       return { injected: r.querySelectorAll("img[src='x']").length,
                pwned: window.__pwned || null,
                name: n.textContent };`,
      (v) => v !== null,
    );

    expect(probe.injected).toBe(0);
    expect(probe.pwned).toBeNull();
    expect(probe.name).toContain("onerror");

    await clearViaOverlay();
  });
});
