/**
 * TCGplayer affiliate links.
 *
 * TCGplayer's affiliate programme runs on Impact: a link earns attribution by
 * going through the `partner.tcgplayer.com` redirector, which forwards to the
 * destination given in `u` with the click id appended.
 *
 * The previous implementation appended `?partner=<id>&utm_*` straight onto a
 * www.tcgplayer.com URL. That is the retired pre-Impact format, and it is worse
 * than unattributed: with a `partner` query parameter present, TCGplayer's Mass
 * Entry page renders its header and footer and nothing else, so the "Buy on
 * TCGPlayer" button landed on a blank page.
 */

/** Impact partner (account) id. */
const TCGPLAYER_PARTNER_ID = "6033214";
/** TCGplayer's deep-link ad and campaign ids, shared by every partner. */
const TCGPLAYER_AD_ID = "1830156";
const TCGPLAYER_CAMPAIGN_ID = "21018";

const AFFILIATE_REDIRECT = `https://partner.tcgplayer.com/c/${TCGPLAYER_PARTNER_ID}/${TCGPLAYER_AD_ID}/${TCGPLAYER_CAMPAIGN_ID}`;

/**
 * Longest affiliate URL we will hand to the browser. The list is encoded twice
 * (once as the `c` parameter, again as the redirector's `u` parameter), so a
 * big list grows quickly; past this size we fall back to the clipboard rather
 * than risk a "URI too long" from the redirector.
 */
export const MAX_TCGPLAYER_URL_LENGTH = 7000;

/** The only origins this extension ever opens for TCGplayer. */
export const TCGPLAYER_ORIGINS = ["https://partner.tcgplayer.com/", "https://www.tcgplayer.com/"] as const;

/** Wrap a tcgplayer.com destination in the affiliate redirector. */
export function tcgplayerAffiliateUrl(destination: string): string {
  return `${AFFILIATE_REDIRECT}?u=${encodeURIComponent(destination)}`;
}

/** Search TCGplayer's Magic catalogue for a card name. */
export function tcgplayerSearchUrl(name: string): string {
  const params = new URLSearchParams({ productLineName: "magic", q: name, view: "grid" });
  return tcgplayerAffiliateUrl(`https://www.tcgplayer.com/search/magic/product?${params.toString()}`);
}

export interface MassEntryLink {
  url: string;
  /**
   * True when the list travels in the URL and Mass Entry opens already filled
   * in. False when it was too long, in which case the caller must tell the
   * user to paste the list from the clipboard.
   */
  prefilled: boolean;
}

/**
 * Build a Mass Entry link for a list of `{quantity, name}` lines.
 *
 * Mass Entry reads the list from the `c` parameter as `<qty> <name>` entries
 * separated by `||`, and matches on card name alone.
 */
export function tcgplayerMassEntryLink(cards: { quantity: number; name: string }[]): MassEntryLink {
  const base = "https://www.tcgplayer.com/massentry";
  const empty: MassEntryLink = { url: tcgplayerAffiliateUrl(`${base}?productline=Magic`), prefilled: false };
  if (cards.length === 0) return empty;

  const list = cards.map((c) => `${c.quantity} ${c.name.replace(/\|\|/g, " ")}`).join("||");
  const url = tcgplayerAffiliateUrl(`${base}?productline=Magic&c=${encodeURIComponent(list)}`);
  return url.length <= MAX_TCGPLAYER_URL_LENGTH ? { url, prefilled: true } : empty;
}

/** Whether a URL is one of the TCGplayer destinations this extension builds. */
export function isTcgplayerUrl(url: unknown): url is string {
  return typeof url === "string" && TCGPLAYER_ORIGINS.some((origin) => url.startsWith(origin));
}
