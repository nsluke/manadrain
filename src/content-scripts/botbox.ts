import { initOverlay } from "./overlay";
import { ensureCardButton, watchPage, type CardIdentity } from "./card-buttons";
import { parseCardUrl } from "../shared/scrape";

const SOURCE = "botbox.dev";

/**
 * Work out which card a pack slot shows.
 *
 * BotBox writes the card's name and its Mana Pool URL (which carries the set
 * and collector number) onto the links inside each slot, so the slot describes
 * itself. That is preferred over the MAIN-world bridge, which pairs slots with
 * BotBox's `currentPack` array by position and is only as right as that
 * pairing; the bridge's stamps remain as a fallback for slots without links.
 */
function identify(slot: HTMLElement): CardIdentity | null {
  const tagged = slot.querySelector<HTMLElement>("[data-card-name]");
  const name = tagged?.getAttribute("data-card-name")?.trim();
  if (name) {
    const printing = parseCardUrl(tagged?.getAttribute("data-manapool-url") || "");
    return { name, set: printing?.set, collectorNumber: printing?.collectorNumber };
  }

  const stamped = slot.getAttribute("data-mp-name")?.trim();
  if (stamped) {
    return {
      name: stamped,
      set: slot.getAttribute("data-mp-set")?.toLowerCase() || undefined,
      collectorNumber: slot.getAttribute("data-mp-number") || undefined,
    };
  }
  return null;
}

function attachButtons() {
  for (const slot of document.querySelectorAll<HTMLElement>(".card")) {
    const card = identify(slot);
    // Not described yet (the pack is still rendering): the next scan picks it up.
    if (!card) continue;
    // BotBox keeps its own "i" details link in the top-right corner.
    ensureCardButton(slot, card, SOURCE, { corner: "top-left" });
  }
}

initOverlay();
// The watcher also reacts to the attributes a slot is described by, so a slot
// identified late (by BotBox or by the bridge) gets its button then.
watchPage(attachButtons);
