/**
 * Mana Pool pricing integration.
 *
 * Flow:
 * 1. Look up Scryfall ID via Scryfall API (using set/number or card name)
 * 2. Query Mana Pool's GET /products/singles?scryfall_ids=... (no auth required)
 * 3. Return price_cents and available_quantity
 *
 * API docs: https://manapool.com/api/docs/v1
 */

const MANAPOOL_API = "https://manapool.com/api/v1";
const SCRYFALL_API = "https://api.scryfall.com";

interface ManaPoolVariant {
  finish_id: string; // "NF" | "FO" | "ET"
  condition_id: string; // "NM" | "LP" | "MP" | "HP" | "DMG"
  low_price: number;
  available_quantity: number;
}

interface ManaPoolProduct {
  name: string;
  set_code: string;
  number: string;
  scryfall_id: string;
  available_quantity: number;
  price_cents: number | null;
  price_cents_foil: number | null;
  price_cents_etched: number | null;
  price_market: number | null;
  price_market_foil: number | null;
  url: string;
  variants?: ManaPoolVariant[];
}

interface ManaPoolResponse {
  meta: { as_of: string };
  data: ManaPoolProduct[];
}

interface ScryfallCard {
  id: string;
  name: string;
  set: string;
  collector_number: string;
  prices?: {
    usd: string | null;
    usd_foil: string | null;
    usd_etched: string | null;
  };
  image_uris?: { normal?: string };
  /** Double-faced cards carry their art per face instead of at the top level. */
  card_faces?: { image_uris?: { normal?: string } }[];
}

interface ScryfallLookup {
  id: string;
  scryfallPrice: number | null;
  scryfallFoilPrice: number | null;
  imageUrl: string | null;
}

export interface PriceResult {
  price: number | null;
  available: boolean;
  foilOnly?: boolean;
  /** Direct CDN URL of the card's front face, when Scryfall knows the card. */
  imageUrl?: string;
}

/** Scryfall's image CDN. Anything else in an API response is not trusted. */
const SCRYFALL_IMAGE_ORIGIN = "https://cards.scryfall.io/";

/**
 * The front-face image for a card, as a direct CDN URL.
 *
 * Resolved here, once, rather than letting each page ask
 * `api.scryfall.com/...?format=image` on hover: that URL is a redirect through
 * the API host, which Mana Pool's own content-security policy does not allow
 * images from, so the preview was simply blocked on that site.
 */
function extractImageUrl(card: ScryfallCard): string | null {
  const url = card.image_uris?.normal ?? card.card_faces?.[0]?.image_uris?.normal;
  return typeof url === "string" && url.startsWith(SCRYFALL_IMAGE_ORIGIN) ? url : null;
}

// Cache scryfall lookups (name/set/number -> id + scryfall prices)
const scryfallCache = new Map<string, { value: ScryfallLookup | null; fetchedAt: number }>();
// Cache price lookups (scryfall_id:foil/nonfoil -> price data)
const priceCache = new Map<string, PriceResult & { fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
// Failed lookups expire much sooner, so a transient network blip or a 429 does
// not keep a card unpriced for the rest of the worker's life.
const NEGATIVE_CACHE_TTL_MS = 30 * 1000;

function cachedScryfall(key: string): { value: ScryfallLookup | null } | undefined {
  const entry = scryfallCache.get(key);
  if (!entry) return undefined;
  const ttl = entry.value === null ? NEGATIVE_CACHE_TTL_MS : CACHE_TTL_MS;
  if (Date.now() - entry.fetchedAt > ttl) {
    scryfallCache.delete(key);
    return undefined;
  }
  return entry;
}

function parsePrice(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const parsed = parseFloat(raw);
  return isNaN(parsed) ? null : parsed;
}

/**
 * Extract the best available USD price from Scryfall's prices object.
 * If foil is requested, tries usd_foil -> usd_etched -> usd.
 * Otherwise tries usd -> usd_foil -> usd_etched.
 */
function extractScryfallPrice(prices?: ScryfallCard["prices"], foil?: boolean): number | null {
  if (!prices) return null;
  if (foil) {
    return parsePrice(prices.usd_foil) ?? parsePrice(prices.usd_etched) ?? parsePrice(prices.usd);
  }
  return parsePrice(prices.usd) ?? parsePrice(prices.usd_foil) ?? parsePrice(prices.usd_etched);
}

/**
 * Look up a card's Scryfall ID and price. Tries set/number first, falls back to name search.
 */
async function getScryfallData(
  name: string,
  set?: string,
  collectorNumber?: string
): Promise<ScryfallLookup | null> {
  const cacheKey = set && collectorNumber
    ? `${set.toLowerCase()}/${collectorNumber}`
    : `name:${name.toLowerCase().trim()}`;

  const cached = cachedScryfall(cacheKey);
  if (cached) return cached.value;

  const byNumberUrl =
    set && collectorNumber
      ? `${SCRYFALL_API}/cards/${encodeURIComponent(set.toLowerCase())}/${encodeURIComponent(collectorNumber)}`
      : null;
  const byNameUrl = `${SCRYFALL_API}/cards/named?exact=${encodeURIComponent(name)}`;

  // Try the exact printing first, then fall back to a name lookup — set codes
  // and collector numbers are scraped from page markup and are often wrong or
  // in a form Scryfall does not recognise, which used to leave the card unpriced.
  const urls = byNumberUrl ? [byNumberUrl, byNameUrl] : [byNameUrl];

  for (const url of urls) {
    const card = await fetchScryfallCard(url);
    if (!card) continue;
    const result: ScryfallLookup = {
      id: card.id,
      scryfallPrice: extractScryfallPrice(card.prices, false),
      scryfallFoilPrice: extractScryfallPrice(card.prices, true),
      imageUrl: extractImageUrl(card),
    };
    scryfallCache.set(cacheKey, { value: result, fetchedAt: Date.now() });
    return result;
  }

  scryfallCache.set(cacheKey, { value: null, fetchedAt: Date.now() });
  return null;
}

async function fetchScryfallCard(url: string): Promise<ScryfallCard | null> {
  try {
    // Scryfall asks clients to send an explicit Accept header. (User-Agent is a
    // forbidden header name for fetch(), so the browser supplies its own.)
    const resp = await fetch(url, { headers: { Accept: "application/json" } });
    if (!resp.ok) return null;
    return (await resp.json()) as ScryfallCard;
  } catch {
    return null;
  }
}

interface ManaPoolPriceData {
  price: number | null;
  foilPrice: number | null;
  etchedPrice: number | null;
  available: boolean;
  foilAvailable: boolean;
  etchedAvailable: boolean;
  foilOnly: boolean;
}

/** Is any listing of this finish actually purchasable right now? */
function finishAvailable(variants: ManaPoolVariant[], finishId: string): boolean {
  return variants.some((v) => v.finish_id === finishId && v.available_quantity > 0);
}

/**
 * Lowest listed price for a finish, in dollars (variant prices are in cents).
 * Only in-stock listings count — a sold-out listing's price is not obtainable.
 */
function lowestVariantPrice(variants: ManaPoolVariant[], finishId: string): number | null {
  const matching = variants.filter(
    (v) => v.finish_id === finishId && v.available_quantity > 0 && v.low_price > 0
  );
  if (matching.length === 0) return null;
  return Math.min(...matching.map((v) => v.low_price)) / 100;
}

/**
 * Fetch prices from Mana Pool for a list of Scryfall IDs.
 * The GET /products/singles endpoint accepts up to 100 scryfall_ids and requires no auth.
 */
async function fetchManaPoolPrices(
  scryfallIds: string[]
): Promise<Map<string, ManaPoolPriceData>> {
  const results = new Map<string, ManaPoolPriceData>();

  // Batch into chunks of 100
  for (let i = 0; i < scryfallIds.length; i += 100) {
    const chunk = scryfallIds.slice(i, i + 100);
    const params = chunk.map((id) => `scryfall_ids=${encodeURIComponent(id)}`).join("&");

    try {
      const resp = await fetch(`${MANAPOOL_API}/products/singles?${params}`, {
        headers: { Accept: "application/json" },
      });

      if (!resp.ok) {
        console.warn(`Mana Pool API returned ${resp.status}`);
        continue;
      }

      const data: ManaPoolResponse = await resp.json();

      for (const product of data.data) {
        // Try top-level prices first
        let price = product.price_cents != null ? product.price_cents / 100 : null;
        let foilPrice = product.price_cents_foil != null ? product.price_cents_foil / 100 : null;
        let etchedPrice = product.price_cents_etched != null ? product.price_cents_etched / 100 : null;

        const variants = product.variants ?? [];
        const hasVariants = variants.length > 0;

        // Availability must be computed per finish, independently of where the
        // price came from. Previously foil/etched availability was only ever
        // assigned inside the `price == null` branches, so a card whose foil
        // price came from the top-level field always reported "out of stock".
        let nonFoilAvailable = hasVariants
          ? finishAvailable(variants, "NF")
          : product.available_quantity > 0;
        let foilAvailable = hasVariants ? finishAvailable(variants, "FO") : false;
        let etchedAvailable = hasVariants ? finishAvailable(variants, "ET") : false;

        // Fall back to variants for prices the top-level fields did not provide.
        if (hasVariants) {
          if (price == null) price = lowestVariantPrice(variants, "NF");
          if (foilPrice == null) foilPrice = lowestVariantPrice(variants, "FO");
          if (etchedPrice == null) etchedPrice = lowestVariantPrice(variants, "ET");
        }

        // Without a variant breakdown the product-level quantity is the only
        // stock signal available, so let a priced finish inherit it.
        if (!hasVariants) {
          foilAvailable = foilPrice != null && product.available_quantity > 0;
          etchedAvailable = etchedPrice != null && product.available_quantity > 0;
          nonFoilAvailable = price != null && product.available_quantity > 0;
        }

        const foilOnly = isFoilOnly(product, variants);

        results.set(product.scryfall_id, {
          price,
          foilPrice,
          etchedPrice,
          available: nonFoilAvailable,
          foilAvailable,
          etchedAvailable,
          foilOnly,
        });
      }
    } catch (err) {
      console.warn("Mana Pool API error:", err);
    }
  }

  return results;
}

/**
 * Whether this printing genuinely exists only in foil.
 *
 * Mana Pool's `variants` are live listings, so "no non-foil listing" also
 * describes a perfectly ordinary card whose non-foil copies happen to be sold
 * out. Claiming foil-only on that basis used to force `foil` on and lock the
 * Foil button, so a temporary stock gap became a permanent state the user
 * could not undo. Only claim foil-only with positive evidence: foil stock
 * exists, no non-foil price is published, and no non-foil listing appears.
 */
function isFoilOnly(product: ManaPoolProduct, variants: ManaPoolVariant[]): boolean {
  if (product.price_cents != null) return false;
  if (variants.length === 0) return false; // no evidence either way
  if (variants.some((v) => v.finish_id === "NF")) return false;
  return variants.some((v) => v.finish_id === "FO" || v.finish_id === "ET");
}

/**
 * Main entry point: given a list of cards (id + name + optional set/number),
 * resolve Scryfall IDs and fetch Mana Pool pricing.
 * Returns a map keyed by card ID (not name) to handle cards with the same name.
 */
export async function fetchCardPrices(
  cards: { id: string; name: string; set?: string; collectorNumber?: string; foil?: boolean }[]
): Promise<Map<string, PriceResult>> {
  const results = new Map<string, PriceResult>();

  // Step 1: Resolve Scryfall IDs and prices (with rate limiting)
  const cardToScryfall = new Map<string, ScryfallLookup>();
  const cardFoilMap = new Map<string, boolean>();

  for (const card of cards) {
    const isFoil = card.foil ?? false;
    cardFoilMap.set(card.id, isFoil);
    const cacheKey = card.set && card.collectorNumber
      ? `${card.set.toLowerCase()}/${card.collectorNumber}`
      : `name:${card.name.toLowerCase().trim()}`;

    // Check price cache first (keyed by scryfall_id + foil status)
    const cachedLookup = cachedScryfall(cacheKey)?.value;
    if (cachedLookup) {
      const priceCacheKey = `${cachedLookup.id}:${isFoil ? "foil" : "nonfoil"}`;
      const cachedPrice = priceCache.get(priceCacheKey);
      if (cachedPrice && Date.now() - cachedPrice.fetchedAt < CACHE_TTL_MS) {
        // Carry foilOnly through: dropping it here meant a cache hit was the one
        // path that could never clear a stale foil-only lock.
        results.set(card.id, {
          price: cachedPrice.price,
          available: cachedPrice.available,
          foilOnly: cachedPrice.foilOnly,
          imageUrl: cachedPrice.imageUrl,
        });
        continue;
      }
    }

    const scryfallData = await getScryfallData(card.name, card.set, card.collectorNumber);
    if (scryfallData) {
      cardToScryfall.set(card.id, scryfallData);
    } else {
      results.set(card.id, { price: null, available: false });
    }

    // Small delay to be polite to Scryfall (they request 50-100ms between requests)
    await new Promise((r) => setTimeout(r, 75));
  }

  // Step 2: Batch fetch from Mana Pool
  const scryfallIds = [...new Set([...cardToScryfall.values()].map((s) => s.id))];
  if (scryfallIds.length > 0) {
    const manaPoolPrices = await fetchManaPoolPrices(scryfallIds);

    for (const [cardId, scryfall] of cardToScryfall) {
      const isFoil = cardFoilMap.get(cardId) ?? false;
      const mpData = manaPoolPrices.get(scryfall.id);

      let price: number | null = null;
      let available = false;
      let foilOnly = false;

      if (mpData) {
        foilOnly = mpData.foilOnly;
        // Availability describes the finish the user actually picked (etched
        // counts as a foil). It must not fall back across finishes the way the
        // price does, or a foil card reads "in stock" on non-foil inventory.
        if (isFoil) {
          price = mpData.foilPrice ?? mpData.etchedPrice ?? mpData.price;
          available = mpData.foilAvailable || mpData.etchedAvailable;
        } else {
          price = mpData.price ?? mpData.foilPrice ?? mpData.etchedPrice;
          available = mpData.available;
        }
      }

      // Fall back to Scryfall price if ManaPool has no price
      if (price == null) {
        price = isFoil
          ? (scryfall.scryfallFoilPrice ?? scryfall.scryfallPrice)
          : (scryfall.scryfallPrice ?? scryfall.scryfallFoilPrice);
      }

      const result: PriceResult = { price, available, foilOnly };
      if (scryfall.imageUrl) result.imageUrl = scryfall.imageUrl;
      results.set(cardId, result);
      const priceCacheKey = `${scryfall.id}:${isFoil ? "foil" : "nonfoil"}`;
      priceCache.set(priceCacheKey, { ...result, fetchedAt: Date.now() });
    }
  }

  return results;
}
