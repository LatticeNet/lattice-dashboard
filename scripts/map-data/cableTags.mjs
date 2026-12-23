/** What the tags of an OpenStreetMap way say about it, for the submarine cable build. */

const TELECOM = /^(fibre_optic|fiber_optic|optical|telephone|telegraph|telephone\/fibre_optic|communication)$/;
const OTHER_USE = /^(power|transmission|sensor|tunnel|mooring|ferry)$/;

/** Tagged as out of use, or ended by the date of the data. */
export function retired(tags, date) {
  if (tags.disused === "yes" || tags.abandoned === "yes") return true;
  if (tags["seamark:cable_submarine:category"] === "disused" || tags["seamark:cable_submarine:status"] === "not_in_use") return true;
  if (Object.keys(tags).some((key) => key.startsWith("disused:") || key.startsWith("abandoned:"))) return true;
  return !!tags.end_date && tags.end_date <= date;
}

/** A telecom cable that is laid and not marked as retired. Power links, umbilicals and plans are not. */
export function isTelecomInUse(tags, date) {
  if (retired(tags, date)) return false;
  if (tags.power || Object.keys(tags).some((key) => key === "construction" || key === "proposed" || key.startsWith("construction:") || key.startsWith("proposed:"))) return false;
  const category = tags["seamark:cable_submarine:category"] ?? "";
  if (OTHER_USE.test(category) || tags.man_made === "pipeline" || tags.tunnel === "yes") return false;
  if (/umbilical|el[eé]trico|elektrod/i.test(tags.name ?? "")) return false;
  return !!tags.communication || !!tags.telecom || tags.man_made === "submarine_cable" || TELECOM.test(category);
}

const SEGMENT = /[\s,(-]*(?:\bseg(?:ment)?\.?\s*[A-Z]?[\d.-]*\d?[A-Z]?|\bphase\s*\d+|\bS\d+(?:\.\d+)?[A-Z]?)\)?$/i;

/**
 * The cable's name without the part of it the way is ("SEA ME WE3-S9" is
 * SEA ME WE3), so the parts are one cable. A name that is only a part number
 * ("Segment 3") names no cable: undefined.
 */
export function cableName(tags) {
  const raw = (tags.name ?? tags["seamark:cable_submarine:name"] ?? tags["seamark:name"] ?? "").trim();
  const name = raw.replace(SEGMENT, "").trim();
  return /\p{L}{2}/u.test(name) ? name : undefined;
}
