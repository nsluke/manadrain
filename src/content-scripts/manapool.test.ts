// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";

const BTN = "[data-mana-pool-btn]";
let env: FakeEnv;

function setUrl(path: string) {
  (window as any).happyDOM.setURL(`https://manapool.com${path}`);
}

async function loadScript(cards: any[] = []) {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") {
      respond({ cards, overlayExpanded: false });
      return true;
    }
    respond({ cards });
    return true;
  });
  await import("./manapool");
  await new Promise((r) => setTimeout(r, 0));
}

const GRID = `
  <li class="tile">
    <a href="/card/c21/263/sol-ring"><img src="a.jpg" alt="Sol Ring - Commander 2021 - Nonfoil"></a>
  </li>`;

beforeEach(() => {
  resetDom();
  env = installFakeExtensionApi("chrome");
});

afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("mana pool detail page", () => {
  beforeEach(() => {
    setUrl("/card/c21/263/sol-ring");
    document.body.innerHTML = `
      <h1>Sol Ring</h1>
      <div class="image-container"><img src="https://images.manapool.com/products/mtg/cards/normal/x.jpg" alt="Sol Ring - C21"></div>`;
  });

  it("adds a button and stamps identity on the container", async () => {
    await loadScript();
    const container = document.querySelector(".image-container") as HTMLElement;
    expect(container.querySelector(BTN)).toBeTruthy();
    expect(container.getAttribute("data-mp-set")).toBe("c21");
  });

  it("keeps the button when an unrelated card update arrives", async () => {
    await loadScript();
    env.emitToListeners({ type: "CARDS_UPDATED", cards: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector(`.image-container ${BTN}`)).toBeTruthy();
  });

  it("skips small thumbnail images", async () => {
    document.body.innerHTML = `
      <div class="image-container"><img src="https://images.manapool.com/products/mtg/cards/small/x.jpg"></div>`;
    await loadScript();
    expect(document.querySelector(BTN)).toBeNull();
  });
});

describe("mana pool SPA navigation", () => {
  it("binds hover listeners only once per element across navigations", async () => {
    // Regression: SvelteKit reuses DOM nodes. The path-change reset cleared
    // PROCESSED_ATTR, so re-processing stacked a fresh mouseenter/mouseleave
    // pair on the same element on every navigation.
    setUrl("/browse");
    document.body.innerHTML = GRID;

    const tile = document.querySelector("li.tile") as HTMLElement;
    let mouseenterBindings = 0;
    const realAdd = tile.addEventListener.bind(tile);
    tile.addEventListener = ((type: string, fn: any, opts: any) => {
      if (type === "mouseenter") mouseenterBindings++;
      return realAdd(type, fn, opts);
    }) as any;

    await loadScript();
    expect(mouseenterBindings).toBe(1);

    // Ten SPA navigations back and forth over the same reused DOM node.
    for (let i = 0; i < 10; i++) {
      setUrl(i % 2 ? "/browse" : `/browse?page=${i}`);
      document.body.appendChild(document.createComment("spa tick"));
      await new Promise((r) => setTimeout(r, 0));
    }

    expect(mouseenterBindings).toBe(1);
    expect(tile.getAttribute("data-mp-bound")).toBe("true");
  });

  it("still shows exactly one button on hover after navigations", async () => {
    setUrl("/browse");
    document.body.innerHTML = GRID;
    await loadScript();

    for (let i = 0; i < 5; i++) {
      setUrl(`/browse?page=${i}`);
      document.body.appendChild(document.createComment("tick"));
      await new Promise((r) => setTimeout(r, 0));
    }

    const tile = document.querySelector("li.tile") as HTMLElement;
    tile.dispatchEvent(new Event("mouseenter"));
    expect(tile.querySelectorAll(BTN)).toHaveLength(1);
  });
});

describe("mana pool browse grid", () => {
  beforeEach(() => {
    setUrl("/browse");
    document.body.innerHTML = GRID;
  });

  it("derives the card name from the image alt text", async () => {
    await loadScript();
    const tile = document.querySelector("li.tile") as HTMLElement;
    expect(tile.getAttribute("data-mp-name")).toBe("Sol Ring");
    expect(tile.getAttribute("data-mp-hover")).toBe("true");
  });

  it("adds and removes the button on hover", async () => {
    await loadScript();
    const tile = document.querySelector("li.tile") as HTMLElement;
    tile.dispatchEvent(new Event("mouseenter"));
    expect(tile.querySelector(BTN)).toBeTruthy();
    tile.dispatchEvent(new Event("mouseleave"));
    expect(tile.querySelector(BTN)).toBeNull();
  });
});

describe("mana pool mass-entry auto-paste", () => {
  it("pastes stored text into the textarea and clears it", async () => {
    setUrl("/add-deck");
    document.body.innerHTML = `<textarea></textarea>`;
    env.store.massEntryText = "1 Sol Ring";
    env.store.massEntryAt = Date.now();

    await loadScript();
    await vi.waitFor(() => {
      expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("1 Sol Ring");
    });
    await vi.waitFor(() => expect(env.store.massEntryText).toBeUndefined());
  });

  it("ignores text older than the freshness window", async () => {
    setUrl("/add-deck");
    document.body.innerHTML = `<textarea></textarea>`;
    env.store.massEntryText = "1 Stale Card";
    env.store.massEntryAt = Date.now() - 60_000;

    await loadScript();
    await new Promise((r) => setTimeout(r, 10));
    expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });
});
