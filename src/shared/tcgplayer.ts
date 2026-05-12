/**
 * TCGPlayer affiliate link configuration.
 *
 * Replace PARTNER_ID with your actual TCGPlayer affiliate partner ID.
 * This is the value from your TCGPlayer affiliate dashboard.
 */

const TCGPLAYER_PARTNER = "6033214";
const TCGPLAYER_UTM_SOURCE = "ManaDrain";

/**
 * Build a TCGPlayer search URL for a card name, with affiliate tracking.
 */
export function tcgplayerSearchUrl(name: string): string {
  const params = new URLSearchParams({
    q: name,
    partner: TCGPLAYER_PARTNER,
    utm_campaign: "affiliate",
    utm_medium: TCGPLAYER_UTM_SOURCE,
    utm_source: TCGPLAYER_UTM_SOURCE,
  });
  return `https://www.tcgplayer.com/search/magic-the-gathering/product?${params.toString()}`;
}

/**
 * Build a TCGPlayer mass entry URL with affiliate tracking.
 */
export function tcgplayerMassEntryUrl(): string {
  const params = new URLSearchParams({
    partner: TCGPLAYER_PARTNER,
    utm_campaign: "affiliate",
    utm_medium: TCGPLAYER_UTM_SOURCE,
    utm_source: TCGPLAYER_UTM_SOURCE,
  });
  return `https://www.tcgplayer.com/massentry?${params.toString()}`;
}
