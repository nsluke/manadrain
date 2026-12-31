import { describe, it, expect } from "vitest";
import type { CardEntry } from "./types";
import { formatTcgPlayerEntry, formatMassEntry } from "./types";
import {
  tcgplayerSearchUrl, tcgplayerMassEntryLink, tcgplayerAffiliateUrl, isTcgplayerUrl, MAX_TCGPLAYER_URL_LENGTH,
} from "./tcgplayer";

function card(overrides: Partial<CardEntry>): CardEntry {
  return {
    id: "x",
    name: "Sol Ring",
    quantity: 1,
    addedFrom: "scryfall.com",
    addedAt: 0,
    ...overrides,
  };
}

/** Where an affiliate link ends up after the redirector. */
function destinationOf(url: string): URL {
  return new URL(new URL(url).searchParams.get("u")!);
}

describe("formatTcgPlayerEntry", () => {
  it("emits only quantity and name, which is what Mass Entry matches on", () => {
    const cards = [
      card({ name: "Sol Ring", set: "c21", collectorNumber: "263", foil: true, quantity: 2 }),
      card({ name: "Lightning Bolt" }),
    ];
    expect(formatTcgPlayerEntry(cards)).toBe("2 Sol Ring\n1 Lightning Bolt");
  });

  it("does not leak Mana Pool syntax that Mass Entry cannot parse", () => {
    const out = formatTcgPlayerEntry([card({ set: "c21", collectorNumber: "263", foil: true })]);
    expect(out).not.toMatch(/[[\]]/);
    expect(out).not.toContain("*F*");
  });
});

describe("formatMassEntry", () => {
  it("still emits Mana Pool syntax for the Mana Pool path", () => {
    expect(formatMassEntry([card({ set: "c21", collectorNumber: "263", foil: true })])).toBe(
      "1 Sol Ring [C21] 263 *F*",
    );
  });
});

describe("affiliate links", () => {
  it("go through TCGplayer's partner redirector with the destination in `u`", () => {
    const url = tcgplayerAffiliateUrl("https://www.tcgplayer.com/massentry?productline=Magic");
    expect(url.startsWith("https://partner.tcgplayer.com/c/6033214/1830156/21018?u=")).toBe(true);
    expect(destinationOf(url).href).toBe("https://www.tcgplayer.com/massentry?productline=Magic");
  });

  it("never put a `partner` parameter on a tcgplayer.com URL", () => {
    // Regression: `?partner=<id>` is the retired affiliate format, and with it
    // present TCGplayer's Mass Entry page renders no content at all — the buy
    // button opened a blank page.
    for (const url of [tcgplayerSearchUrl("Sol Ring"), tcgplayerMassEntryLink([card({})]).url, tcgplayerMassEntryLink([]).url]) {
      expect(destinationOf(url).searchParams.has("partner")).toBe(false);
      expect(new URL(url).searchParams.has("partner")).toBe(false);
    }
  });
});

describe("tcgplayerSearchUrl", () => {
  it("searches the Magic catalogue for the card name", () => {
    const destination = destinationOf(tcgplayerSearchUrl("Atraxa, Praetors' Voice"));
    expect(destination.origin + destination.pathname).toBe("https://www.tcgplayer.com/search/magic/product");
    expect(destination.searchParams.get("q")).toBe("Atraxa, Praetors' Voice");
    expect(destination.searchParams.get("productLineName")).toBe("magic");
  });

  it("percent-encodes the card name so it cannot break out of the URL", () => {
    const url = tcgplayerSearchUrl('Bolt" onmouseover="alert(1)');
    expect(url).not.toContain('"');
    expect(url).not.toContain(" ");
    expect(destinationOf(url).searchParams.get("q")).toBe('Bolt" onmouseover="alert(1)');
  });
});

describe("tcgplayerMassEntryLink", () => {
  it("carries the list in the link so Mass Entry opens already filled in", () => {
    const link = tcgplayerMassEntryLink([
      card({ name: "Sol Ring", quantity: 2 }),
      card({ name: "Delver of Secrets // Insectile Aberration" }),
      card({ name: "Atraxa, Praetors' Voice" }),
    ]);
    expect(link.prefilled).toBe(true);
    const destination = destinationOf(link.url);
    expect(destination.origin + destination.pathname).toBe("https://www.tcgplayer.com/massentry");
    expect(destination.searchParams.get("productline")).toBe("Magic");
    expect(destination.searchParams.get("c")).toBe(
      "2 Sol Ring||1 Delver of Secrets // Insectile Aberration||1 Atraxa, Praetors' Voice",
    );
  });

  it("keeps a name from splitting the list in two", () => {
    const link = tcgplayerMassEntryLink([card({ name: "Evil||9 Black Lotus" })]);
    expect(destinationOf(link.url).searchParams.get("c")).toBe("1 Evil 9 Black Lotus");
  });

  it("falls back to an empty Mass Entry page when the list is too long for a URL", () => {
    const many = Array.from({ length: 400 }, (_, i) => card({ name: `A Fairly Long Card Name Number ${i}` }));
    const link = tcgplayerMassEntryLink(many);
    expect(link.prefilled).toBe(false);
    expect(link.url.length).toBeLessThan(MAX_TCGPLAYER_URL_LENGTH);
    expect(destinationOf(link.url).searchParams.has("c")).toBe(false);
  });

  it("stays prefilled for a typical commander deck", () => {
    const deck = Array.from({ length: 100 }, (_, i) => card({ name: `Typical Card Name ${i}` }));
    expect(tcgplayerMassEntryLink(deck).prefilled).toBe(true);
  });

  it("links to an empty Mass Entry page for an empty list", () => {
    const link = tcgplayerMassEntryLink([]);
    expect(link.prefilled).toBe(false);
    expect(destinationOf(link.url).pathname).toBe("/massentry");
  });
});

describe("isTcgplayerUrl", () => {
  it("accepts only the TCGplayer links this extension builds", () => {
    expect(isTcgplayerUrl(tcgplayerSearchUrl("Sol Ring"))).toBe(true);
    expect(isTcgplayerUrl("https://www.tcgplayer.com/massentry")).toBe(true);
    // The background opens whatever passes this check, so nothing else may.
    expect(isTcgplayerUrl("https://partner.tcgplayer.com.evil.example/")).toBe(false);
    expect(isTcgplayerUrl("https://evil.example/?https://www.tcgplayer.com/")).toBe(false);
    expect(isTcgplayerUrl("javascript:alert(1)")).toBe(false);
    expect(isTcgplayerUrl("http://www.tcgplayer.com/")).toBe(false);
    expect(isTcgplayerUrl(undefined)).toBe(false);
    expect(isTcgplayerUrl({ url: "https://www.tcgplayer.com/" })).toBe(false);
  });
});
