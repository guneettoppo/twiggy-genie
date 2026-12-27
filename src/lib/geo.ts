export const CITY_CENTERS: Record<string, { lat: number; lng: number; areas: string[] }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, areas: ["Indiranagar", "Koramangala", "HSR Layout", "Jayanagar"] },
  Mumbai: { lat: 19.076, lng: 72.8777, areas: ["Bandra West", "Powai", "Andheri East", "Lower Parel"] },
  Delhi: { lat: 28.6139, lng: 77.209, areas: ["Hauz Khas", "Saket", "Connaught Place", "Lajpat Nagar"] },
  Hyderabad: { lat: 17.385, lng: 78.4867, areas: ["Banjara Hills", "Jubilee Hills", "Gachibowli", "Madhapur"] },
  Chennai: { lat: 13.0827, lng: 80.2707, areas: ["Adyar", "Velachery", "T. Nagar", "Anna Nagar"] },
  Pune: { lat: 18.5204, lng: 73.8567, areas: ["Koregaon Park", "Baner", "Kothrud", "Viman Nagar"] },
};

export const CITIES = Object.keys(CITY_CENTERS);

export function cityOrDefault(city?: string | null): string {
  if (!city) return "Bengaluru";
  const hit = CITIES.find((c) => c.toLowerCase() === city.trim().toLowerCase());
  return hit ?? "Bengaluru";
}

/** Deterministic pseudo-random offset so a city-only profile still gets a stable address. */
export function addressForCity(city: string, seed: string): { address: string; lat: number; lng: number } {
  const c = CITY_CENTERS[cityOrDefault(city)];
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const area = c.areas[h % c.areas.length];
  const dLat = ((h % 97) - 48) / 2000; // ±~2.4 km
  const dLng = (((h >> 7) % 97) - 48) / 2000;
  return {
    address: `${area}, ${cityOrDefault(city)}`,
    lat: Number((c.lat + dLat).toFixed(6)),
    lng: Number((c.lng + dLng).toFixed(6)),
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Delivery by bike in Indian traffic: ~22 km/h door to door, min 4 minutes. */
export function travelMinutes(fromLat: number, fromLng: number, toLat: number, toLng: number): number {
  const km = haversineKm(fromLat, fromLng, toLat, toLng);
  return Math.max(4, Math.round((km / 22) * 60));
}

export function distanceKm(...args: [number, number, number, number]): number {
  return Number(haversineKm(...args).toFixed(2));
}
