import { describe, it, expect } from "vitest";
import { parseCardUrl, safeDecode, nameFromImageLabel, foldName, realCardName } from "./scrape";

describe("parseCardUrl", () => {
  it("parses a standard card URL", () => {
    expect(parseCardUrl("/card/ecl/391/selfless-safewright")).toEqual({
      set: "ecl",
      collectorNumber: "391",
      name: "selfless safewright",
    });
  });

  it("parses a URL with encoded star in collector number", () => {
    expect(parseCardUrl("/card/sld/1496%E2%98%85/command-tower")).toEqual({
      set: "sld",
      collectorNumber: "1496★",
      name: "command tower",
    });
  });

  it("parses a URL with literal star in collector number", () => {
    expect(parseCardUrl("/card/sld/1496★/command-tower")).toEqual({
      set: "sld",
      collectorNumber: "1496★",
      name: "command tower",
    });
  });

  it("parses a URL with letter suffix in collector number", () => {
    expect(parseCardUrl("/card/clb/471/abdel-adrian-gorions-ward")).toEqual({
      set: "clb",
      collectorNumber: "471",
      name: "abdel adrian gorions ward",
    });
  });

  it("parses a full URL with query params", () => {
    expect(parseCardUrl("/card/sld/1496%E2%98%85/command-tower?finish=foil")).toEqual({
      set: "sld",
      collectorNumber: "1496★",
      name: "command tower",
    });
  });

  it("parses a full URL with hash", () => {
    expect(parseCardUrl("/card/ecl/110/moonshadow#details")).toEqual({
      set: "ecl",
      collectorNumber: "110",
      name: "moonshadow",
    });
  });

  it("returns null for non-card URLs", () => {
    expect(parseCardUrl("/search?q=lightning+bolt")).toBeNull();
    expect(parseCardUrl("/set/ecl")).toBeNull();
    expect(parseCardUrl("/add-deck")).toBeNull();
  });

  it("handles collector numbers with letter suffixes", () => {
    expect(parseCardUrl("/card/cmm/260a/some-card")).toEqual({
      set: "cmm",
      collectorNumber: "260a",
      name: "some card",
    });
  });

  it("lower-cases the set code and accepts absolute URLs", () => {
    expect(parseCardUrl("https://scryfall.com/card/C21/263/sol-ring")).toEqual({
      set: "c21",
      collectorNumber: "263",
      name: "sol ring",
    });
  });

  it("does not throw on a malformed percent-escape", () => {
    // One bad link must not abort the scan of a whole page.
    expect(parseCardUrl("/card/sld/100%/sol-ring")).toEqual({
      set: "sld",
      collectorNumber: "100%",
      name: "sol ring",
    });
  });
});

describe("safeDecode", () => {
  it("decodes valid escapes and returns malformed input unchanged", () => {
    expect(safeDecode("1494%E2%98%85")).toBe("1494★");
    expect(safeDecode("%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("nameFromImageLabel", () => {
  it("strips Scryfall's trailing set and collector number", () => {
    expect(nameFromImageLabel("Sol Ring (Commander 2021 #263)")).toBe("Sol Ring");
    expect(nameFromImageLabel("Delver of Secrets // Insectile Aberration (Innistrad: Midnight Hunt #47)")).toBe(
      "Delver of Secrets // Insectile Aberration",
    );
    expect(nameFromImageLabel("Sol Ring (Secret Lair Drop #1494★)")).toBe("Sol Ring");
  });

  it("keeps parentheses that belong to the card name", () => {
    expect(nameFromImageLabel("Erase (Not the Urza's Legacy One) (Unhinged #10)")).toBe(
      "Erase (Not the Urza's Legacy One)",
    );
    expect(nameFromImageLabel("B.F.M. (Big Furry Monster) (Unglued #28)")).toBe("B.F.M. (Big Furry Monster)");
  });

  it("returns a bare name unchanged and tolerates missing labels", () => {
    expect(nameFromImageLabel("  Sol Ring ")).toBe("Sol Ring");
    expect(nameFromImageLabel("")).toBe("");
    expect(nameFromImageLabel(null)).toBe("");
    expect(nameFromImageLabel(undefined)).toBe("");
  });
});

describe("foldName", () => {
  it("reduces a name to the letters and digits a URL slug keeps", () => {
    expect(foldName("Atraxa, Praetors' Voice")).toBe("atraxapraetorsvoice");
    expect(foldName("atraxa-praetors-voice")).toBe("atraxapraetorsvoice");
    expect(foldName("Lim-Dûl's Vault")).toBe("limdulsvault");
    expect(foldName("Borrowing 100,000 Arrows")).toBe("borrowing100000arrows");
  });
});

describe("realCardName", () => {
  it("takes the real name out of a printed-name title when the URL agrees", () => {
    expect(realCardName("Vivi's Thunder Magic (Lightning Bolt)", "lightning bolt")).toBe("Lightning Bolt");
    // A printing in a constructed language has no printed name Mana Pool can show.
    expect(realCardName("  (Sol Ring)", "sol ring")).toBe("Sol Ring");
  });

  it("leaves a card whose own name has parentheses alone", () => {
    expect(realCardName("Erase (Not the Urza's Legacy One)", "erase not the urzas legacy one")).toBe(
      "Erase (Not the Urza's Legacy One)",
    );
    expect(realCardName("B.F.M. (Big Furry Monster)", "bfm big furry monster")).toBe("B.F.M. (Big Furry Monster)");
  });

  it("returns an ordinary name unchanged", () => {
    expect(realCardName(" Sol Ring ", "sol ring")).toBe("Sol Ring");
    expect(realCardName("Sol Ring", "something else entirely")).toBe("Sol Ring");
  });
});
