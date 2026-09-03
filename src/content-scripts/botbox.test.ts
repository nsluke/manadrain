// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom } from "../test-support/dom";

const BTN = "[data-mana-pool-btn]";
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
  await import("./botbox");
  await new Promise((r) => setTimeout(r, 0));
}

/** Stand in for the MAIN-world bridge stamping card data onto a slot. */
function stamp(el: Element, name: string, set = "blb", number = "1") {
  el.setAttribute("data-mp-name", name);
  el.setAttribute("data-mp-set", set);
  el.setAttribute("data-mp-number", number);
}

/** Simulate the host app re-rendering a slot with a different card. */
async function rerenderSlot(el: Element, name: string) {
  el.querySelector(BTN)?.remove();
  stamp(el, name);
  document.body.appendChild(document.createComment("pack tick"));
  await new Promise((r) => setTimeout(r, 80));
}

beforeEach(() => {
  resetDom();
  (window as any).happyDOM.setURL("https://botbox.dev/");
  env = installFakeExtensionApi("chrome");
  vi.useRealTimers();
});

afterEach(() => {
  env.restore();
  vi.resetModules();
});

describe("botbox pack slots", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="packarea"><div class="card"></div><div class="card"></div></div>`;
    document.querySelectorAll(".card").forEach((el, i) => stamp(el, i === 0 ? "Sol Ring" : "Mana Crypt", "blb", String(i + 1)));
  });

  it("adds a button to every card slot", async () => {
    await loadScript();
    expect(document.querySelectorAll(BTN)).toHaveLength(2);
  });

  it("adds the card stamped on the clicked slot", async () => {
    await loadScript();
    env.sent.length = 0;
    (document.querySelectorAll(BTN)[1] as HTMLElement).click();
    const add = env.sent.find((m) => m.type === "ADD_CARD");
    expect(add?.card).toMatchObject({ name: "Mana Crypt", set: "blb", collectorNumber: "2" });
    expect(add?.card.addedFrom).toBe("botbox.dev");
  });

  it("shows a checkmark on the clicked slot", async () => {
    await loadScript();
    const btn = document.querySelectorAll(BTN)[0] as HTMLElement;
    btn.click();
    expect(btn.textContent).toBe("✓");
  });

  it("does NOT carry the checkmark to a different card in the same slot", async () => {
    // Regression: the checkmark was keyed by grid index, so opening a new pack
    // showed a stale ✓ on whatever card next occupied that position.
    await loadScript();
    const slot = document.querySelectorAll(".card")[0];
    (slot.querySelector(BTN) as HTMLElement).click();
    expect(slot.querySelector(BTN)!.textContent).toBe("✓");

    await rerenderSlot(slot, "Black Lotus");

    const fresh = slot.querySelector(BTN) as HTMLElement;
    expect(fresh).toBeTruthy();
    expect(fresh.textContent).toBe("+");
  });

  it("does restore the checkmark when the SAME card is re-rendered", async () => {
    await loadScript();
    const slot = document.querySelectorAll(".card")[0];
    (slot.querySelector(BTN) as HTMLElement).click();

    await rerenderSlot(slot, "Sol Ring");

    expect((slot.querySelector(BTN) as HTMLElement).textContent).toBe("✓");
  });

  it("clears the checkmark on its own after the display window", async () => {
    await loadScript();
    const slot = document.querySelectorAll(".card")[0];
    const btn = slot.querySelector(BTN) as HTMLElement;
    btn.click();
    expect(btn.textContent).toBe("✓");
    await vi.waitFor(() => expect(btn.textContent).toBe("+"), { timeout: 3000 });
  });
});

describe("botbox before the bridge has stamped data", () => {
  it("still attaches a button but adds nothing when clicked", async () => {
    document.body.innerHTML = `<div id="packarea"><div class="card"></div></div>`;
    await loadScript();

    const btn = document.querySelector(BTN) as HTMLElement;
    expect(btn).toBeTruthy();
    env.sent.length = 0;
    btn.click();
    expect(env.sent.some((m) => m.type === "ADD_CARD")).toBe(false);
  });

  it("does not share one checkmark key across unstamped slots", async () => {
    document.body.innerHTML = `<div id="packarea"><div class="card"></div><div class="card"></div></div>`;
    await loadScript();

    const btns = document.querySelectorAll(BTN);
    (btns[0] as HTMLElement).click();
    // A shared "null" key would light up every unstamped slot at once.
    expect((btns[1] as HTMLElement).textContent).toBe("+");
  });
});
