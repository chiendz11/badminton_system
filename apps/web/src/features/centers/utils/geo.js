const EARTH_RADIUS_KM = 6371;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Great-circle distance in kilometers between two WGS84 coordinates.
 * Returns null if any coordinate is missing or non-finite.
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const aLat = toFiniteNumber(lat1);
  const aLng = toFiniteNumber(lng1);
  const bLat = toFiniteNumber(lat2);
  const bLng = toFiniteNumber(lng2);
  if (aLat === null || aLng === null || bLat === null || bLng === null) {
    return null;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const a =
    sinDLat * sinDLat +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function formatDistanceKm(distanceKm) {
  if (!Number.isFinite(distanceKm)) return null;
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  return `${distanceKm.toFixed(1)} km`;
}

const CITY_TOKENS = new Set([
  "hà nội",
  "ha noi",
  "tp hà nội",
  "tp. hà nội",
  "hồ chí minh",
  "ho chi minh",
  "tp hồ chí minh",
  "tp. hồ chí minh",
  "tp hcm",
  "tp.hcm",
  "hcm",
  "đà nẵng",
  "da nang",
  "việt nam",
  "viet nam",
]);

/**
 * Extracts district/area name from comma-separated Vietnamese street addresses.
 */
export function extractDistrict(address) {
  if (!address || typeof address !== "string") return "Khác";
  const parts = address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return "Khác";

  let candidate = parts.length >= 2 ? parts[parts.length - 1] : parts[0];
  if (CITY_TOKENS.has(candidate.toLowerCase()) && parts.length >= 2) {
    candidate = parts[parts.length - 2];
  } else if (parts.length >= 3) {
    candidate = parts[parts.length - 2];
  }

  const normalized = candidate
    .replace(/^(quận|huyện|thị xã|thành phố|tp\.?|q\.?|h\.?)\s+/i, "")
    .trim();
  return normalized || "Khác";
}

/**
 * Returns the lowest positive hourly rate across weekday and weekend pricing bands.
 */
export function getStartingPrice(center) {
  const weekday = Array.isArray(center?.pricing?.weekday)
    ? center.pricing.weekday
    : [];
  const weekend = Array.isArray(center?.pricing?.weekend)
    ? center.pricing.weekend
    : [];
  const prices = [...weekday, ...weekend]
    .map((band) => Number(band?.price))
    .filter((price) => Number.isFinite(price) && price > 0);
  if (prices.length === 0) return null;
  return Math.min(...prices);
}

/**
 * Builds a Google Maps navigation link using coordinates when available,
 * falling back to an address/name search query.
 */
export function buildDirectionsUrl(center) {
  const lat = toFiniteNumber(center?.latitude);
  const lng = toFiniteNumber(center?.longitude);
  if (lat !== null && lng !== null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  const query = encodeURIComponent(
    center?.address || center?.name || "Sân cầu lông Hà Nội",
  );
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}
