/**
 * Markup shaped like the supported sites as they are actually served.
 *
 * Each builder is a trimmed copy of the live DOM (captured December 2026), with
 * the same nesting, class names and data attributes the content scripts key
 * on. The suite used to run against invented markup — a bare `<a><img></a>` —
 * which kept passing after EDHREC and Mana Pool redesigned and the extension
 * stopped working on both. When a site changes, update the builder here first
 * and let the tests say what broke.
 *
 * Shared by the unit tests (simulated DOM) and the end-to-end suites (real
 * browsers), so both exercise the same shapes.
 */

/** 1x1 transparent GIF, so fixtures never make a network request for art. */
export const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

const page = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

// ---------------------------------------------------------------- Scryfall

export interface ScryfallCard {
  /** English Oracle name, as it appears in the image label. */
  name: string;
  setName: string;
  set: string;
  number: string;
  /** What the text column prints: differs from `name` on foreign printings. */
  printedNames?: string[];
  /** Double-faced: render a back face too. */
  doubleFaced?: boolean;
}

export const SOL_RING: ScryfallCard = { name: "Sol Ring", setName: "Commander 2021", set: "c21", number: "263" };
export const BLACK_LOTUS: ScryfallCard = { name: "Black Lotus", setName: "Limited Edition Alpha", set: "lea", number: "232" };

const scryfallLabel = (c: ScryfallCard) => `${c.name} (${c.setName} #${c.number})`;
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const scryfallHref = (c: ScryfallCard) => `https://scryfall.com/card/${c.set}/${encodeURIComponent(c.number)}/${slug(c.name)}`;

/** One `.card-profile`: the whole of a card page, or one result in "full" view. */
export function scryfallProfile(c: ScryfallCard): string {
  const label = scryfallLabel(c);
  const face = (side: string) =>
    `<div class="card-image-${side}"><img class="card ${c.set} border-black" title="${label}" alt="${label}" src="${PIXEL}"></div>`;
  const names = (c.printedNames ?? c.name.split(" // "))
    .map((n) => `<h1 class="card-text-title"><span class="card-text-card-name"> ${n} </span></h1>`)
    .join("");
  return `
    <div class="card-profile"><div class="inner-flex">
      <div class="card-image">${face("front")}${c.doubleFaced ? face("back") : ""}</div>
      <div class="card-text">${names}</div>
      <div class="prints">
        <div class="print-langs"><a class="print-langs-item current" href="${scryfallHref(c)}">en</a></div>
        <table class="prints-table"><tbody>
          <tr><td><a href="/card/zzz/1/some-other-printing">Another Set</a></td></tr>
          <tr class="current"><td><a href="${scryfallHref(c).replace("https://scryfall.com", "")}">${c.setName}</a></td></tr>
        </tbody></table>
      </div>
    </div></div>`;
}

export function scryfallCardPage(c: ScryfallCard = SOL_RING): string {
  const shown = c.printedNames ? `${c.printedNames[0]} (${c.name})` : c.name;
  return page(`${shown} · ${c.setName} (${c.set.toUpperCase()}) #${c.number} · Scryfall Magic: The Gathering Search`, scryfallProfile(c));
}

export function scryfallGridTile(c: ScryfallCard): string {
  const label = scryfallLabel(c);
  return `
    <div class="card-grid-item" data-card-id="${c.set}-${c.number}">
      <a class="card-grid-item-card" href="${scryfallHref(c)}">
        <span class="card-grid-item-invisible-label" aria-hidden="true">${c.name}</span>
        <div class="card-grid-item-card-faces"><div class="card-grid-item-card-front">
          <img class="card ${c.set} border-black" title="${label}" alt="${label}" loading="eager" src="${PIXEL}">
        </div></div>
      </a>
    </div>`;
}

export function scryfallSearchPage(cards: ScryfallCard[] = [SOL_RING, BLACK_LOTUS]): string {
  return page(
    "search · Scryfall Magic: The Gathering Search",
    `<div class="card-grid"><div class="card-grid-inner">${cards.map(scryfallGridTile).join("")}</div></div>`,
  );
}

// ------------------------------------------------------------------ EDHREC

const EDHREC_IMG = "https://card-images.edhrec.com";

/**
 * A card tile in the default view. `faces` lists the per-face captions; the
 * tile-level control carries the full name.
 */
export function edhrecTile(name: string, faces: string[] = [name]): string {
  const face = (caption: string, side: "front" | "back") => `
    <div class="wz3HWa_card${side === "front" ? "Front wz3HWa_raised" : "Back"}">
      <a class="piGH7G_container" href="/cards/${slug(faces[0])}" style="position:relative">
        <img alt="" class="piGH7G_image" decoding="async" role="presentation" src="${EDHREC_IMG}/grid/${side}/d/0/d0d33d52-3d28-4635-b985-51e126289259.webp?1">
        <span class="piGH7G_name">${caption}</span>
      </a>
      ${side === "front" ? `<button type="button" class="wz3HWa_name">${name}</button>` : ""}
    </div>`;
  return `
    <div class="_1abGTq_main"><div class="wz3HWa_container wz3HWa_hasPrices" data-cardfaces-prices="true" data-cardfaces-variant="standard">
      <div class="wz3HWa_faces">${faces.length > 1 ? face(faces[1], "back") : ""}${face(faces[0], "front")}</div>
      <div class="Tst9Ya_container"><a href="https://manapool.com/card/c21/263/${slug(faces[0])}" target="_blank">$1.53</a></div>
    </div></div>`;
}

/** The cropped artwork EDHREC puts in page headers: a card image URL, but not a card. */
export function edhrecHeaderArt(name: string): string {
  return `<div class="u3wUQG_container"><img alt="Card art for ${name}" class="j1rNta_image" src="${EDHREC_IMG}/art/front/d/0/d0d33d52-3d28-4635-b985-51e126289259.webp?1"></div>`;
}

/** A row in the text view. */
export function edhrecTextRow(name: string): string {
  return `<li><span><a class="_dGxrq_card" data-state="closed" href="/cards/${slug(name.split(" // ")[0])}"><span>${name}</span></a></span></li>`;
}

export function edhrecPage(cards: string[] = ["Sol Ring", "Mana Crypt"]): string {
  return page(
    "Atraxa, Praetors' Voice | EDHREC",
    `<header><nav><a href="/cards/atraxa-praetors-voice">As Card</a></nav></header>
     <main>${edhrecHeaderArt("Atraxa, Praetors' Voice")}${cards.map((c) => edhrecTile(c)).join("")}</main>
     <next-route-announcer></next-route-announcer>`,
  );
}

// --------------------------------------------------------------- Mana Pool

const MANAPOOL_IMG = "https://images.manapool.com/products/mtg/cards";

export interface ManaPoolCard {
  name: string;
  setName: string;
  set: string;
  /** As it appears in the URL path, i.e. percent-encoded. */
  number: string;
  finish?: string;
}

export const MP_SOL_RING: ManaPoolCard = { name: "Sol Ring", setName: "Commander 2021", set: "c21", number: "263" };
export const MP_SOL_RING_SLD: ManaPoolCard = {
  name: "Sol Ring", setName: "Secret Lair Drop", set: "sld", number: "1494%E2%98%85", finish: "Galaxy Foil, Borderless",
};

const manapoolHref = (c: ManaPoolCard) => `/card/${c.set}/${c.number}/${slug(c.name)}`;
const manapoolAlt = (c: ManaPoolCard) => [c.name, c.setName, c.finish].filter(Boolean).join(" - ");

/** The framed card image, with the click-through link Mana Pool lays over it on tiles. */
function manapoolFrame(c: ManaPoolCard, size: "normal" | "small", overlayLink: boolean): string {
  return `
    <div class="perspective-1000 relative z-0 overflow-hidden rounded" role="document" style="position:relative">
      <div class="z-10 m-auto flex aspect-[0.714/1] justify-center"><div class="image-container svelte-9slxcr">
        <img class="relative z-30 h-full w-full" src="${MANAPOOL_IMG}/${size}/front/2/1/21365def-bec7-4ec0-a1e9-34c85bf6c274.jpg" alt="${manapoolAlt(c)}" width="488" height="680">
      </div></div>
      ${overlayLink ? `<a href="${manapoolHref(c)}" tabindex="-1" aria-hidden="true" class="absolute inset-0 z-30 svelte-9slxcr"></a>` : ""}
    </div>`;
}

export function manapoolTile(c: ManaPoolCard): string {
  return `
    <li class="w-full flex-1" data-card-id="${c.set}-${c.number}" data-browse-item-key="card:${c.set}-${c.number}">
      <article data-sveltekit-preload-data="off" class="group relative h-full rounded-lg">
        <a href="${manapoolHref(c)}" class="absolute inset-0 z-0 rounded-lg" aria-label="View ${c.name}"></a>
        <div class="pointer-events-none flex h-full w-full flex-col p-3">
          <div class="pointer-events-auto cursor-pointer">${manapoolFrame(c, "normal", true)}</div>
          <div><h3 class="text-sm font-medium">${c.name}</h3><p class="text-sm">${c.setName}</p></div>
        </div>
      </article>
    </li>`;
}

export function manapoolBrowsePage(cards: ManaPoolCard[] = [MP_SOL_RING, MP_SOL_RING_SLD]): string {
  return page("Buy MTG Singles | Magic: The Gathering Cards | Mana Pool", `<ul>${cards.map(manapoolTile).join("")}</ul>`);
}

/** A card's own page: its image (plus the hidden mobile thumbnail) and a carousel of other printings. */
export function manapoolCardPage(c: ManaPoolCard = MP_SOL_RING, otherPrintings: ManaPoolCard[] = [MP_SOL_RING_SLD]): string {
  return page(
    `${c.name} (${c.set.toUpperCase()} #${c.number}) from $1.37 – MTG Card Prices | Mana Pool`,
    `<h1>${c.name}</h1>
     <div class="mx-auto w-3/4" id="main-image">${manapoolFrame(c, "normal", false)}</div>
     <div class="hidden" id="thumb">${manapoolFrame(c, "small", false)}</div>
     <h2>More printings</h2>
     <ul id="printings">${otherPrintings.map(manapoolTile).join("")}</ul>`,
  );
}

/** Mass entry (/add-deck): one textarea the page binds its list to. */
export function manapoolMassEntryPage(): string {
  return page(
    "Buy an MTG Deck with Mass Entry | Mana Pool",
    `<main><h1>Mass entry</h1>
       <textarea id="decklist" name="decklist" placeholder="Paste your decklist here..." rows="2"></textarea>
       <button disabled>Optimize Price</button>
     </main>`,
  );
}

// ------------------------------------------------------------------ BotBox

export interface BotboxCard {
  name: string;
  set: string;
  number: string;
}

export const BB_THREE_TREE_CITY: BotboxCard = { name: "Three Tree City", set: "blb", number: "340" };
export const BB_SWAMP: BotboxCard = { name: "Swamp", set: "blb", number: "270" };

/** A pack slot. BotBox describes the card on the links inside it. */
export function botboxSlot(c: BotboxCard): string {
  const data = `data-card-uuid="${c.set}-${c.number}" data-card-name="${c.name}" data-manapool-url="https://manapool.com/card/${c.set}/${c.number}/${slug(c.name)}"`;
  return `
    <div class="card rare" style="position:relative">
      <a href="/card/${c.set}-${c.number}/${slug(c.name)}" class="card-detail-link" title="Card details and price history" ${data}>i</a>
      <p class="quantity"></p>
      <a href="https://partner.tcgplayer.com/x" target="_blank" ${data}><img width="745" height="1040" aria-hidden="true" src="${PIXEL}"></a>
      <p class="cardinfo">$42.91 — rare</p>
    </div>`;
}

export function botboxPage(cards: BotboxCard[] = [BB_THREE_TREE_CITY, BB_SWAMP]): string {
  return page("MTG Booster Pack Simulator", `<div class="left-section"><div id="pack" class="pack packbound">${cards.map(botboxSlot).join("")}</div></div>`);
}

/** Everything inside <body>, for tests that assign `document.body.innerHTML`. */
export function bodyOf(html: string): string {
  return html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("</body>"));
}
