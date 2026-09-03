// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";

let env: FakeEnv;

async function loadScript() {
  env.setBackgroundHandler((msg, _s, respond) => {
    if (msg.type === "GET_CARDS") {
      respond({ cards: [], overlayExpanded: false });
      return true;
    }
    respond({ cards: [] });
    return true;
  });
  await import("./edhrec");
  await new Promise((r) => setTimeout(r, 0));
}

/** Buttons the script injected, excluding the overlay's own shadow-DOM UI. */
function addButtons(): HTMLElement[] {
  return [...document.body.querySelectorAll("button")].filter(
    (b) => b.title === "Add to ManaDrain Shopping List",
  ) as HTMLElement[];
}

const img = (name: string) =>
  `<img alt="${name}" src="https://cards.scryfall.io/normal/${name}.jpg">`;

beforeEach(() => {
  resetDom();
  (window as any).happyDOM.setURL("https://edhrec.com/commanders/sol-ring");
  env = installFakeExtensionApi("chrome");
});

afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("edhrec card grids", () => {
  it("gives every card in a grid its own button", async () => {
    // Each card wrapped in its own anchor — the common EDHREC layout.
    document.body.innerHTML = `
      <div class="cardlists">
        <div class="Card_container__abc"><a href="/cards/sol-ring">${img("Sol Ring")}</a></div>
        <div class="Card_container__abc"><a href="/cards/arcane-signet">${img("Arcane Signet")}</a></div>
        <div class="Card_container__abc"><a href="/cards/command-tower">${img("Command Tower")}</a></div>
      </div>`;
    await loadScript();

    // Regression: a wrapper matching [class*='card'] used to be claimed by the
    // first image, leaving every other card in the grid permanently without one.
    expect(addButtons().length).toBeGreaterThanOrEqual(3);
  });

  it("does not let an outer grid wrapper swallow its siblings", async () => {
    document.body.innerHTML = `
      <div class="card-grid">
        <a href="/cards/sol-ring">${img("Sol Ring")}</a>
        <a href="/cards/mana-crypt">${img("Mana Crypt")}</a>
      </div>`;
    await loadScript();

    const anchors = [...document.querySelectorAll("a")];
    for (const a of anchors) {
      expect(a.querySelector("button")).toBeTruthy();
    }
  });

  it("adds the card named by the image when its button is clicked", async () => {
    document.body.innerHTML = `
      <div class="Card_container__x"><a href="/cards/sol-ring">${img("Sol Ring")}</a></div>`;
    await loadScript();

    env.sent.length = 0;
    addButtons()[0].click();
    const add = env.sent.find((m) => m.type === "ADD_CARD");
    expect(add?.card.name).toBe("Sol Ring");
    expect(add?.card.addedFrom).toBe("edhrec.com");
  });

  it("ignores images that are not card art", async () => {
    document.body.innerHTML = `
      <div class="header"><img alt="EDHREC logo" src="/static/logo.png"></div>`;
    await loadScript();
    expect(addButtons()).toHaveLength(0);
  });

  it("strips the back face from a double-faced card name", async () => {
    document.body.innerHTML = `
      <div class="Card_container__x"><a href="/cards/x">${img("Front // Back")}</a></div>`;
    await loadScript();

    env.sent.length = 0;
    addButtons()[0].click();
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.name).toBe("Front");
  });
});

describe("edhrec text links", () => {
  it("adds an inline button next to a text-only card link", async () => {
    document.body.innerHTML = `<p>Try <a href="/cards/sol-ring">Sol Ring</a> in this deck.</p>`;
    await loadScript();

    const btns = addButtons();
    expect(btns).toHaveLength(1);
    env.sent.length = 0;
    btns[0].click();
    expect(env.sent.find((m) => m.type === "ADD_CARD")?.card.name).toBe("sol ring");
  });

  it("does not attach a second button when the DOM mutates repeatedly", async () => {
    document.body.innerHTML = `<p>Try <a href="/cards/sol-ring">Sol Ring</a>.</p>`;
    await loadScript();

    for (let i = 0; i < 5; i++) {
      document.body.appendChild(document.createComment(`tick ${i}`));
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(addButtons()).toHaveLength(1);
  });
});
