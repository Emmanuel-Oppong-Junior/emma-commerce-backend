import { GhanaRegion, ZoneAreaLevel } from '../generated/prisma/client';

/** `extensions.reason` when an address is outside every active delivery zone (or outside Ghana). */
export const DELIVERY_UNAVAILABLE = 'DELIVERY_UNAVAILABLE';

/**
 * A zone entry as stored: a region, a town, or an area within a town (towns and areas normalised). A town or area may
 * name its region, so a town name found in several regions belongs to the zone of each region separately.
 */
export interface ZoneAreaValue {
  level: ZoneAreaLevel;
  region: GhanaRegion | null;
  town: string | null;
  area: string | null;
}

/** An entry with its town and area as staff typed them (null where the entry has none). */
export interface TypedZoneArea extends ZoneAreaValue {
  townName: string | null;
  areaName: string | null;
}

/** What an entry is given as: a region alone, or a town (optionally in a region) and optionally an area within it. */
export interface ZoneAreaSpec {
  region?: GhanaRegion | null;
  town?: string | null;
  area?: string | null;
}

/** The parts of an address a zone is matched on. */
export interface AddressPlace {
  country: string;
  region: GhanaRegion | null;
  city: string;
  area: string | null;
}

/**
 * The form towns and areas are compared in: accents and apostrophes dropped, lower case, any other run of characters
 * that are not letters or digits one space, trimmed. "East-Legon", "east  legon" and "Éast Legon" are all "east legon".
 * The backfill of 20261207100000_delivery_rates applies the same rule in SQL.
 */
export function normalisePlaceName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** A town or area as staff typed it, for display: trimmed, runs of spaces one space; matching uses the key only. */
export function displayPlaceName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Whether a stored address country means Ghana: "GH" since Ghana addresses (P1-G), "Ghana" on older rows. */
export function isGhana(country: string): boolean {
  return ['gh', 'ghana'].includes(normalisePlaceName(country));
}

// Normalised names never contain "|" and regions are upper-case enum values, so the keys cannot collide.
const regionPrefix = (region: GhanaRegion | null) => (region ? `${region}|` : '');

/**
 * The canonical key of an entry, unique across zones (ZoneArea.matchKey; the ZoneArea_shape_check constraint builds the
 * same): REGION:GREATER_ACCRA, TOWN:accra, TOWN:GREATER_ACCRA|accra, AREA:accra|osu, AREA:GREATER_ACCRA|accra|osu.
 */
export function matchKey(value: ZoneAreaValue): string {
  switch (value.level) {
    case ZoneAreaLevel.REGION:
      return `REGION:${value.region}`;
    case ZoneAreaLevel.TOWN:
      return `TOWN:${regionPrefix(value.region)}${value.town}`;
    case ZoneAreaLevel.AREA:
      return `AREA:${regionPrefix(value.region)}${value.town}|${value.area}`;
  }
}

/**
 * Turns an entry as given into its stored form, or the reason it is invalid: a region alone, or a town (with or
 * without its region) and optionally an area within it; names must not normalise to nothing.
 */
export function toZoneArea(spec: ZoneAreaSpec): ZoneAreaValue | string {
  const town = spec.town == null ? null : normalisePlaceName(spec.town);
  const area = spec.area == null ? null : normalisePlaceName(spec.area);
  const region = spec.region ?? null;
  if (town === '' || area === '') return 'Zone towns and areas must contain letters or digits';
  if (region && town === null && area === null) return { level: ZoneAreaLevel.REGION, region, town: null, area: null };
  if (town !== null) {
    return area === null
      ? { level: ZoneAreaLevel.TOWN, region, town, area: null }
      : { level: ZoneAreaLevel.AREA, region, town, area };
  }
  return 'A zone area is a region alone, or a town (optionally with its region) and optionally an area of that town';
}

/**
 * The keys an address could match, most specific first: the area of the town in its region, the area of the town in
 * any region, the town in its region, the town in any region, the region.
 */
export function candidateKeys(place: Pick<AddressPlace, 'region' | 'city' | 'area'>): string[] {
  const town = normalisePlaceName(place.city);
  const area = place.area ? normalisePlaceName(place.area) : '';
  const region = place.region;
  return [
    ...(town && area && region ? [`AREA:${region}|${town}|${area}`] : []),
    ...(town && area ? [`AREA:${town}|${area}`] : []),
    ...(town && region ? [`TOWN:${region}|${town}`] : []),
    ...(town ? [`TOWN:${town}`] : []),
    ...(region ? [`REGION:${region}`] : []),
  ];
}

/**
 * The zone covering an address: its most specific matching entry among `entries` (those of active zones), in the
 * order of `candidateKeys` (an area beats its town, a town in the address's region beats the same name in any region,
 * a town beats the region). Null outside Ghana or when nothing matches: delivery there is not offered, never free.
 */
export function matchZone<T extends ZoneAreaValue & { zoneId: string }>(
  entries: readonly T[],
  place: AddressPlace,
): T | null {
  if (!isGhana(place.country)) return null;
  const byKey = new Map(entries.map((entry) => [matchKey(entry), entry]));
  for (const key of candidateKeys(place)) {
    const entry = byKey.get(key);
    if (entry) return entry;
  }
  return null;
}
