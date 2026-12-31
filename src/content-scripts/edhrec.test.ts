// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installFakeExtensionApi, type FakeEnv } from "../test-support/fake-extension-api";
import { resetDom, settle, drainScans } from "../test-support/dom";
import { BTN, buttons, entry, identities, loadContentScript, setUrl } from "../test-support/content-script";
import { bodyOf, edhrecPage, edhrecTile, edhrecTextRow, edhrecHeaderArt } from "../test-support/site-fixtures";
import type { CardEntry } from "../shared/types";

let env: FakeEnv;

/** Next.js adds this element once React has taken over the page. */
const HYDRATED = "<next-route-announcer></next-route-announcer>";

/** The script waits ~400ms after hydration before touching the page. */
const load = (cards: CardEntry[] = []) => loadContentScript(env, () => import("./edhrec"), cards, 650);

beforeEach(() => {
  resetDom();
  setUrl("https://edhrec.com/commanders/atraxa-praetors-voice");
  env = installFakeExtensionApi("chrome");
});

afterEach(async () => {
  await drainScans();
  env.restore();
  vi.resetModules();
});

describe("edhrec hydration", () => {
  it("adds nothing to the page until React has hydrated it", async () => {
    // Inserting into server-rendered markup before hydration is a mismatch:
    // React throws error #418 and re-renders the page, wiping the panel.
    document.body.innerHTML = edhrecTile("Sol Ring");
    await load();
    expect(buttons()).toHaveLength(0);
    // The panel itself is safe to add early: React leaves unknown <body> children alone.
    expect(document.getElementById("mana-pool-shopping-overlay")).toBeTruthy();

    document.body.insertAdjacentHTML("beforeend", HYDRATED);
    await settle(650);
    expect(identities()).toEqual(["Sol Ring"]);
  });
});

describe("edhrec card tiles", () => {
  it("gives every tile one button on its image, by name only", async () => {
    document.body.innerHTML = bodyOf(edhrecPage(["Sol Ring", "Mana Crypt", "Atraxa, Praetors' Voice"]));
    await load();
    expect(identities()).toEqual(["Sol Ring", "Mana Crypt", "Atraxa, Praetors' Voice"]);
    for (const face of document.querySelectorAll(".piGH7G_container")) {
      expect(face.querySelectorAll(`:scope > ${BTN}`)).toHaveLength(1);
    }
  });

  it("ignores header artwork and navigation links that merely point at a card", async () => {
    document.body.innerHTML = bodyOf(edhrecPage(["Sol Ring"]));
    await load();
    expect(document.querySelector(`.u3wUQG_container ${BTN}`)).toBeNull();
    expect(document.querySelector(`nav ${BTN}`)).toBeNull();
    expect(document.querySelector(`nav + ${BTN}, nav a + ${BTN}`)).toBeNull();
    expect(buttons()).toHaveLength(1);
  });

  it("does not add stray text buttons beside a tile's own links", async () => {
    // Regression: every tile used to get an inline "+" wedged in after its
    // image link — 288 of them on a commander page — and none on the image.
    document.body.innerHTML = HYDRATED + edhrecTile("Sol Ring");
    await load();
    expect(buttons().map((b) => b.getAttribute("data-mp-variant"))).toEqual(["corner"]);
  });

  it("adds the card by name when clicked, without following the link", async () => {
    document.body.innerHTML = HYDRATED + edhrecTile("Atraxa, Praetors' Voice");
    await load();
    env.sent.length = 0;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    buttons()[0].dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(env.sent).toContainEqual({
      type: "ADD_CARD",
      card: { name: "Atraxa, Praetors' Voice", set: undefined, collectorNumber: undefined, addedFrom: "edhrec.com" },
    });
  });

  it("shows a card as in the list whichever printing was added elsewhere", async () => {
    // EDHREC recommends cards, not printings. A Sol Ring added from Scryfall
    // is still "Sol Ring" here.
    document.body.innerHTML = HYDRATED + edhrecTile("Sol Ring") + edhrecTile("Mana Crypt");
    await load([entry()]);
    expect(buttons().map((b) => b.textContent)).toEqual(["✓", "+"]);
  });

  it("removes every printing of the card when a selected button is clicked", async () => {
    document.body.innerHTML = HYDRATED + edhrecTile("Sol Ring");
    await load([entry(), entry({ id: "sol ring", set: undefined, collectorNumber: undefined })]);
    env.sent.length = 0;
    buttons()[0].click();
    expect(env.sent.filter((m) => m.type === "REMOVE_CARD").map((m) => m.id)).toEqual(["sol ring__c21__263", "sol ring"]);
  });

  it("uses the full name on both faces of a double-faced card", async () => {
    document.body.innerHTML =
      HYDRATED + edhrecTile("Delver of Secrets // Insectile Aberration", ["Delver of Secrets", "Insectile Aberration"]);
    await load();
    expect(identities()).toEqual([
      "Delver of Secrets // Insectile Aberration",
      "Delver of Secrets // Insectile Aberration",
    ]);
  });

  it("never treats a set symbol as a card", async () => {
    document.body.innerHTML = `${HYDRATED}<a href="/sets/trk"><img alt="" src="https://card-images.edhrec.com/sets/trk.svg?1"><span>Star Trek</span></a>`;
    await load();
    expect(buttons()).toHaveLength(0);
  });

  it("does not attach a second button when the page keeps mutating", async () => {
    document.body.innerHTML = HYDRATED + edhrecTile("Sol Ring");
    await load();
    for (let i = 0; i < 5; i++) {
      document.body.insertAdjacentHTML("beforeend", "<span>noise</span>");
      await settle(80);
    }
    expect(buttons()).toHaveLength(1);
  });
});

describe("edhrec text and table views", () => {
  it("puts a button at the end of each row, named from the link text", async () => {
    // Reading the name back out of the URL lost its punctuation
    // ("atraxa praetors voice"), which no store search matches.
    document.body.innerHTML = `${HYDRATED}<ul>${edhrecTextRow("Atraxa, Praetors' Voice")}${edhrecTextRow("Sol Ring")}</ul>`;
    await load();
    expect(identities()).toEqual(["Atraxa, Praetors' Voice", "Sol Ring"]);
    for (const row of document.querySelectorAll("li")) {
      // Inside the row, so the row keeps its height.
      const btn = row.querySelector(`:scope > ${BTN}`) as HTMLElement;
      expect(btn.getAttribute("data-mp-variant")).toBe("row");
    }
  });

  it("skips links whose text is not the card they point at", async () => {
    document.body.innerHTML = `${HYDRATED}<ul>
      <li><a href="/cards/atraxa-praetors-voice">As Card</a></li>
      <li><a href="/cards/sol-ring">View details</a></li>
      ${edhrecTextRow("Sol Ring")}
    </ul>`;
    await load();
    expect(identities()).toEqual(["Sol Ring"]);
  });

  it("accepts accented names and double-faced names against their plain slugs", async () => {
    document.body.innerHTML = `${HYDRATED}<ul>
      <li><a href="/cards/lim-duls-vault">Lim-Dûl's Vault</a></li>
      ${edhrecTextRow("Delver of Secrets // Insectile Aberration")}
    </ul>`;
    await load();
    expect(identities()).toEqual(["Lim-Dûl's Vault", "Delver of Secrets // Insectile Aberration"]);
  });

  it("falls back to a button after the link when several cards share a paragraph", async () => {
    document.body.innerHTML = `${HYDRATED}<p>Run <a href="/cards/sol-ring">Sol Ring</a> and <a href="/cards/mana-crypt">Mana Crypt</a>.</p>`;
    await load();
    expect(buttons().map((b) => b.getAttribute("data-mp-variant"))).toEqual(["inline", "inline"]);
    expect(document.querySelector(`a[href="/cards/sol-ring"] + ${BTN}`)).toBeTruthy();
  });

  it("uses the table row as the hover area for a table cell", async () => {
    document.body.innerHTML = `${HYDRATED}<table><tbody><tr id="r"><td>4</td><td><span><a href="/cards/sol-ring">Sol Ring</a></span></td></tr></tbody></table>`;
    await load();
    expect(document.querySelector(`td > ${BTN}`)).toBeTruthy();
    expect(document.getElementById("r")!.getAttribute("data-mana-pool-scope")).toBe("true");
  });

  it("ignores card art in the header when there are no tiles at all", async () => {
    document.body.innerHTML = HYDRATED + edhrecHeaderArt("Atraxa, Praetors' Voice");
    await load();
    expect(buttons()).toHaveLength(0);
  });
});
