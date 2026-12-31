import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { until, By } from "selenium-webdriver";
import { launchFirefox, buildXpi, type FirefoxFixture } from "./firefox-harness";
import {
  PIXEL, scryfallCardPage, scryfallSearchPage, edhrecPage, manapoolBrowsePage, manapoolCardPage,
  manapoolMassEntryPage, botboxPage,
} from "../src/test-support/site-fixtures";

/**
 * Real-Firefox coverage.
 *
 * Content pages are driven through a local proxy that answers for the real
 * hostnames. The popup and print pages are extension pages, which geckodriver
 * will not navigate to directly; `openExtensionPage` opens them from
 * privileged script instead, so they are exercised in a real Firefox too.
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

const IDENTITIES = `
  return [...document.querySelectorAll('[data-mana-pool-btn]')].map(b =>
    [b.dataset.mpName, b.dataset.mpSet, b.dataset.mpNumber].filter(v => v != null).join('|'));
`;

const shadowClick = (selector: string) => `
  const host = document.getElementById('mana-pool-shopping-overlay');
  const el = host.shadowRoot.querySelector(${JSON.stringify(selector)});
  if (el) el.click();
  return !!el;
`;

let nav = 0;

/** Serve a fixture on a supported site's hostname and wait for the overlay. */
async function open(url: string, html: string) {
  ff.serve(html);
  // Unique URL per navigation so no response can be reused from cache.
  await ff.driver.get(`${url}${url.includes("?") ? "&" : "?"}t=${++nav}`);
  await ff.driver.wait(until.elementLocated(By.css("#mana-pool-shopping-overlay")), 20_000);
}

async function openScryfall(html = scryfallCardPage()) {
  await open("http://scryfall.com/card/c21/263/sol-ring", html);
  await poll<number>(`return document.querySelectorAll('[data-mana-pool-btn]').length;`, (n) => n > 0);
}

/**
 * Run `action`, wait for the tab it opens, and return the address that tab was
 * sent to. HTTPS is routed to a dead port here, so the tab never loads — but
 * it keeps its address. Waits for an address starting with `prefix` rather
 * than reading whatever the tab shows first (it starts out blank).
 */
async function addressOfTabOpenedBy(action: () => Promise<unknown>, prefix: string): Promise<string> {
  const home = await ff.driver.getWindowHandle();
  const before = await ff.driver.getAllWindowHandles();
  await action();

  let fresh: string | undefined;
  for (let i = 0; i < 100 && !fresh; i++) {
    fresh = (await ff.driver.getAllWindowHandles()).find((h) => !before.includes(h));
    if (!fresh) await new Promise((r) => setTimeout(r, 100));
  }
  if (!fresh) throw new Error("no tab was opened");

  await ff.driver.switchTo().window(fresh);
  try {
    return await poll<string>(
      `const href = String(location.href || "");
       if (href.startsWith("about:neterror")) return new URL(href).searchParams.get("u") || "";
       return href;`,
      (v) => typeof v === "string" && v.startsWith(prefix),
      15_000,
    );
  } finally {
    await ff.driver.close();
    await ff.driver.switchTo().window(home);
  }
}

/** What Mana Pool's page does with the `deck` parameter. */
function decodeDeck(url: string): string {
  const param = new URL(url).searchParams.get("deck")!;
  return Buffer.from(param.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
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

  it("does not inject on an unsupported origin", async () => {
    ff.serve("<html><body>nope</body></html>");
    await ff.driver.get("http://example.com/");
    expect(
      await ff.driver.executeScript(`return !!document.getElementById('mana-pool-shopping-overlay');`),
    ).toBe(false);
  });
});

describe("firefox: card buttons on each site's real markup", () => {
  it("scryfall grid", async () => {
    await open("http://scryfall.com/search?q=ring", scryfallSearchPage());
    expect(await poll<string[]>(IDENTITIES, (v) => v.length === 2)).toEqual(["Sol Ring|c21|263", "Black Lotus|lea|232"]);
  });

  it("edhrec tiles", async () => {
    await open("http://edhrec.com/commanders/x", edhrecPage(["Sol Ring", "Mana Crypt"]));
    expect(await poll<string[]>(IDENTITIES, (v) => v.length === 2)).toEqual(["Sol Ring", "Mana Crypt"]);
  });

  it("mana pool browse tiles", async () => {
    await open("http://manapool.com/cards", manapoolBrowsePage());
    expect(await poll<string[]>(IDENTITIES, (v) => v.length === 2)).toEqual(["Sol Ring|c21|263", "Sol Ring|sld|1494★"]);
  });

  it("mana pool card page", async () => {
    await open("http://manapool.com/card/c21/263/sol-ring", manapoolCardPage());
    expect(await poll<string[]>(IDENTITIES, (v) => v.length === 2)).toEqual(["Sol Ring|c21|263", "Sol Ring|sld|1494★"]);
  });

  it("botbox pack slots", async () => {
    await open("http://botbox.dev/", botboxPage());
    expect(await poll<string[]>(IDENTITIES, (v) => v.length === 2)).toEqual(["Three Tree City|blb|340", "Swamp|blb|270"]);
  });

  it("styles the button from the extension stylesheet and reveals it on hover", async () => {
    await open("http://scryfall.com/search?q=ring", scryfallSearchPage());
    await poll<number>(`return document.querySelectorAll('[data-mana-pool-btn]').length;`, (n) => n === 2);
    const idle = await ff.driver.executeScript(
      `const b = document.querySelector('[data-mana-pool-btn]'); const cs = getComputedStyle(b);
       return { opacity: cs.opacity, width: cs.width, position: cs.position };`,
    );
    expect(idle).toEqual({ opacity: "0", width: "30px", position: "absolute" });

    const tile = await ff.driver.findElement(By.css(".card-grid-item-card"));
    await ff.driver.actions({ async: true }).move({ origin: tile }).perform();
    await poll<string>(`return getComputedStyle(document.querySelector('[data-mana-pool-btn]')).opacity;`, (v) => v === "1");
  });
});

describe("firefox: add round-trip through the background script", () => {
  it("adds a card with a real click and renders it in the overlay", async () => {
    // The regression this guards: on Firefox the shim used to throw before the
    // overlay could ever render, leaving the panel permanently empty.
    await openScryfall();
    await clearViaOverlay();

    await (await ff.driver.findElement(By.css("[data-mana-pool-btn]"))).click();
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);
    expect(names).toEqual(["Sol Ring"]);
    // The click was swallowed by the button rather than followed as a link.
    expect(await ff.driver.getCurrentUrl()).toContain("/card/c21/263/sol-ring");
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

  it("puts the panel back when the page wipes <body>", async () => {
    await ff.driver.executeScript(`document.body.replaceChildren();`);
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);
    expect(names).toEqual(["Sol Ring"]);
  });

  it("opens TCGplayer through the affiliate redirect from the panel's buy button", async () => {
    await openScryfall();
    const address = await addressOfTabOpenedBy(
      () => ff.driver.executeScript(shadowClick("#btn-tcgplayer")),
      "https://partner.tcgplayer.com/",
    );

    expect(address).toMatch(/^https:\/\/partner\.tcgplayer\.com\/c\/6033214\/1830156\/21018\?u=/);
    const destination = new URL(new URL(address).searchParams.get("u")!);
    expect(destination.pathname).toBe("/massentry");
    expect(destination.searchParams.get("c")).toBe("2 Sol Ring");
  });

  it("opens Mana Pool mass entry with the list in the link", async () => {
    await openScryfall();
    const address = await addressOfTabOpenedBy(
      () => ff.driver.executeScript(shadowClick("#btn-open")),
      "https://manapool.com/",
    );

    expect(address.startsWith("https://manapool.com/add-deck?deck=")).toBe(true);
    expect(decodeDeck(address)).toBe("2 Sol Ring [C21] 263");
  });

  it("removes the card from the overlay", async () => {
    await openScryfall();
    await ff.driver.executeScript(shadowClick('[data-action="delete"]'));
    const names = await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 0);
    expect(names).toEqual([]);
  });
});

describe("firefox: extension pages", () => {
  it("drives the popup: list, quantity, foil and clear", async () => {
    await openScryfall();
    await clearViaOverlay();
    await (await ff.driver.findElement(By.css("[data-mana-pool-btn]"))).click();
    await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);

    const close = await ff.openExtensionPage("popup/popup.html");
    try {
      await poll<number>(`return document.querySelectorAll('.card-item').length;`, (n) => n === 1);
      expect(await ff.driver.executeScript(`return document.querySelector('.card-meta').textContent;`)).toBe(
        "C21 #263 · scryfall.com",
      );

      await (await ff.driver.findElement(By.css('[data-action="inc"]'))).click();
      await poll<string>(`return document.querySelector('.qty-value').textContent;`, (v) => v === "2");

      await (await ff.driver.findElement(By.css(".foil-btn"))).click();
      await poll<boolean>(`return document.querySelector('.foil-btn').classList.contains('active');`, (v) => v === true);

      await (await ff.driver.findElement(By.css("#btn-export"))).click();
      expect(await ff.driver.executeScript(`return document.querySelectorAll('#export-menu.show .export-option').length;`)).toBe(7);

      await (await ff.driver.findElement(By.css("#btn-clear"))).click();
      await poll<number>(`return document.querySelectorAll('.card-item').length;`, (n) => n === 0);
    } finally {
      await close();
    }
  });

  it("renders the print page with a slot per copy", async () => {
    await openScryfall();
    await clearViaOverlay();
    await (await ff.driver.findElement(By.css("[data-mana-pool-btn]"))).click();
    await poll<string[] | null>(CARD_NAMES, (v) => Array.isArray(v) && v.length === 1);
    await ff.driver.executeScript(shadowClick('[data-action="inc"]'));
    await poll<string | null>(
      `return document.getElementById('mana-pool-shopping-overlay').shadowRoot.querySelector('.qty-value')?.textContent ?? null;`,
      (v) => v === "2",
    );

    const close = await ff.openExtensionPage("print/print.html");
    try {
      await poll<number>(`return document.querySelectorAll('.card-slot img').length;`, (n) => n === 2);
      const info = await poll<string>(`return document.getElementById('page-info').textContent;`, (v) => v.includes("2 cards"));
      expect(info).toContain("1 page");
    } finally {
      await close();
    }
    await clearViaOverlay();
  });
});

describe("firefox: mana pool mass entry hand-off", () => {
  it("types a handed-over list into the mass entry box", async () => {
    // The fallback for a list too long for a link. Leave one in storage the
    // way the panel does, then visit the page it is meant for.
    await openScryfall();
    const close = await ff.openExtensionPage("popup/popup.html");
    try {
      await ff.driver.executeAsyncScript(
        `const done = arguments[arguments.length - 1];
         browser.storage.local.set({ massEntryText: "1 Sol Ring\\n2 Lightning Bolt", massEntryAt: Date.now() }).then(() => done());`,
      );
    } finally {
      await close();
    }

    await open("http://manapool.com/add-deck", manapoolMassEntryPage());
    const value = await poll<string>(`return document.querySelector("textarea").value;`, (v) => v !== "");
    expect(value).toBe("1 Sol Ring\n2 Lightning Bolt");
  });
});

describe("firefox: hostile card data", () => {
  it("renders a scripted card name as text, not markup", async () => {
    const payload = `Bolt"><img src=x onerror="window.__pwned=1"><span data-x="`;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

    await openScryfall(
      `<!doctype html><html><head><title>${esc(payload)} · Set (C21) #263</title></head><body>
        <div class="card-image"><div class="card-image-front">
          <img src="${PIXEL}" alt="${esc(payload)} (Some Set #263)">
        </div></div>
        <span class="card-text-card-name">${esc(payload)}</span>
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
