// Western Cape emergency areas — used by EmergencyButton to show LOCAL numbers
// based on the caller's GPS location (or the area they pick manually). All data
// is bundled into the app so it works offline. National numbers live in the
// component and always show; this file holds the local, area-specific layer.
//
// Sources: Western Cape Government emergency numbers (district fire & rescue);
// NSRI national emergency line 087 094 9774 (dispatches the nearest station),
// with verified direct station numbers where published. Town coordinates are
// approximate centres, used only to pick the nearest area / NSRI station.

export type Item = { label?: string; number: string; tel: string };
export type Group = { cat: string; sub: string; items: Item[]; open?: boolean };
export type DistrictKey = "westcoast" | "winelands" | "overberg" | "gardenroute" | "karoo" | "capetown";
export type District = { key: DistrictKey; name: string; fire: Item };
export type Nsri = { name: string; item: Item; lat: number; lng: number };
export type Area = { key: string; name: string; district: DistrictKey; lat: number; lng: number; groups?: Group[] };

const NN = "087 094 9774";
const NNT = "0870949774";

export const DISTRICTS: Record<DistrictKey, District> = {
  westcoast:   { key: "westcoast",   name: "West Coast",        fire: { label: "Fire & rescue (West Coast)",        number: "022 433 8700", tel: "0224338700" } },
  winelands:   { key: "winelands",   name: "Cape Winelands",    fire: { label: "Fire & rescue (Cape Winelands)",    number: "021 887 4446", tel: "0218874446" } },
  overberg:    { key: "overberg",    name: "Overberg",          fire: { label: "Fire & rescue (Overberg)",          number: "028 425 1690", tel: "0284251690" } },
  gardenroute: { key: "gardenroute", name: "Garden Route",      fire: { label: "Fire & rescue (Garden Route)",      number: "044 805 5071", tel: "0448055071" } },
  karoo:       { key: "karoo",       name: "Central Karoo",     fire: { label: "Fire & rescue (Central Karoo)",     number: "023 414 2603", tel: "0234142603" } },
  capetown:    { key: "capetown",    name: "City of Cape Town", fire: { label: "Fire & rescue (City of Cape Town)", number: "021 480 7700", tel: "0214807700" } },
};

export const NSRI_STATIONS: Nsri[] = [
  { name: "Lambert's Bay",      lat: -32.09, lng: 18.30, item: { number: NN, tel: NNT } },
  { name: "St Helena Bay",      lat: -32.74, lng: 18.01, item: { number: "082 757 2154", tel: "0827572154" } },
  { name: "Mykonos / Saldanha", lat: -33.05, lng: 17.96, item: { number: "022 714 1726", tel: "0227141726" } },
  { name: "Yzerfontein",        lat: -33.34, lng: 18.15, item: { number: NN, tel: NNT } },
  { name: "Melkbosstrand",      lat: -33.72, lng: 18.44, item: { number: NN, tel: NNT } },
  { name: "Table Bay",          lat: -33.90, lng: 18.42, item: { number: "021 449 3500", tel: "0214493500" } },
  { name: "Bakoven",            lat: -33.96, lng: 18.37, item: { number: NN, tel: NNT } },
  { name: "Hout Bay",           lat: -34.05, lng: 18.35, item: { number: NN, tel: NNT } },
  { name: "Kommetjie",          lat: -34.13, lng: 18.33, item: { number: NN, tel: NNT } },
  { name: "Simon's Town",       lat: -34.19, lng: 18.43, item: { number: NN, tel: NNT } },
  { name: "Strandfontein",      lat: -34.09, lng: 18.56, item: { number: NN, tel: NNT } },
  { name: "Gordon's Bay",       lat: -34.16, lng: 18.86, item: { number: NN, tel: NNT } },
  { name: "Kleinmond",          lat: -34.34, lng: 19.03, item: { number: NN, tel: NNT } },
  { name: "Hermanus",           lat: -34.42, lng: 19.24, item: { number: NN, tel: NNT } },
  { name: "Gansbaai",           lat: -34.58, lng: 19.35, item: { number: NN, tel: NNT } },
  { name: "Agulhas",            lat: -34.83, lng: 20.01, item: { number: NN, tel: NNT } },
  { name: "Witsand",            lat: -34.40, lng: 20.84, item: { number: NN, tel: NNT } },
  { name: "Still Bay",          lat: -34.37, lng: 21.42, item: { number: NN, tel: NNT } },
  { name: "Mossel Bay",         lat: -34.18, lng: 22.15, item: { number: "044 604 6271", tel: "0446046271" } },
  { name: "Wilderness",         lat: -33.99, lng: 22.58, item: { number: NN, tel: NNT } },
  { name: "Knysna",             lat: -34.08, lng: 23.05, item: { number: NN, tel: NNT } },
  { name: "Plettenberg Bay",    lat: -34.05, lng: 23.37, item: { number: NN, tel: NNT } },
];

// St Helena Bay keeps its full, curated local block.
const SHB_GROUPS: Group[] = [
  { cat: "Ambulance", sub: "Public (St Helena Bay)", open: true, items: [
    { label: "Public ambulance", number: "10177", tel: "10177" },
    { label: "Vredenburg Hospital", number: "022 709 7200", tel: "0227097200" },
  ] },
  { cat: "Police", sub: "SAPS St Helena Bay", items: [
    { number: "022 736 8060", tel: "0227368060" },
    { number: "022 736 8061", tel: "0227368061" },
    { number: "022 736 8073", tel: "0227368073" },
    { label: "If busy", number: "082 443 8384", tel: "0824438384" },
  ] },
  { cat: "Fire", sub: "SBM Fire Services", items: [
    { number: "022 713 1815", tel: "0227131815" },
    { number: "086 007 3473", tel: "0860073473" },
  ] },
  { cat: "Emergency Vet", sub: "Langebaan and Vredenburg", items: [
    { number: "063 112 8693", tel: "0631128693" },
  ] },
  { cat: "NSRI", sub: "Sea Rescue", items: [
    { label: "Station St Helena Bay", number: "082 757 2154", tel: "0827572154" },
    { label: "Station Saldanha", number: "022 714 1726", tel: "0227141726" },
    { label: "NSRI national", number: "087 094 9774", tel: "0870949774" },
  ] },
];

export const AREAS: Area[] = [
  { key: "sthelenabay", name: "St Helena Bay", district: "westcoast", lat: -32.76, lng: 18.02, groups: SHB_GROUPS },
  { key: "vredenburg", name: "Vredenburg", district: "westcoast", lat: -32.91, lng: 17.99 },
  { key: "saldanha", name: "Saldanha", district: "westcoast", lat: -33.01, lng: 17.94 },
  { key: "langebaan", name: "Langebaan", district: "westcoast", lat: -33.09, lng: 18.03 },
  { key: "paternoster", name: "Paternoster", district: "westcoast", lat: -32.81, lng: 17.89 },
  { key: "velddrif", name: "Velddrif", district: "westcoast", lat: -32.78, lng: 18.16 },
  { key: "lambertsbay", name: "Lambert's Bay", district: "westcoast", lat: -32.09, lng: 18.30 },
  { key: "clanwilliam", name: "Clanwilliam", district: "westcoast", lat: -32.18, lng: 18.89 },
  { key: "vredendal", name: "Vredendal", district: "westcoast", lat: -31.67, lng: 18.50 },
  { key: "malmesbury", name: "Malmesbury", district: "westcoast", lat: -33.46, lng: 18.73 },
  { key: "darling", name: "Darling", district: "westcoast", lat: -33.38, lng: 18.38 },
  { key: "stellenbosch", name: "Stellenbosch", district: "winelands", lat: -33.93, lng: 18.86 },
  { key: "paarl", name: "Paarl", district: "winelands", lat: -33.73, lng: 18.96 },
  { key: "wellington", name: "Wellington", district: "winelands", lat: -33.64, lng: 19.01 },
  { key: "worcester", name: "Worcester", district: "winelands", lat: -33.65, lng: 19.45 },
  { key: "ceres", name: "Ceres", district: "winelands", lat: -33.37, lng: 19.31 },
  { key: "robertson", name: "Robertson", district: "winelands", lat: -33.80, lng: 19.88 },
  { key: "hermanus", name: "Hermanus", district: "overberg", lat: -34.42, lng: 19.24 },
  { key: "gansbaai", name: "Gansbaai", district: "overberg", lat: -34.58, lng: 19.35 },
  { key: "kleinmond", name: "Kleinmond", district: "overberg", lat: -34.34, lng: 19.03 },
  { key: "caledon", name: "Caledon", district: "overberg", lat: -34.23, lng: 19.43 },
  { key: "bredasdorp", name: "Bredasdorp", district: "overberg", lat: -34.53, lng: 20.04 },
  { key: "swellendam", name: "Swellendam", district: "overberg", lat: -34.02, lng: 20.44 },
  { key: "mosselbay", name: "Mossel Bay", district: "gardenroute", lat: -34.18, lng: 22.15 },
  { key: "george", name: "George", district: "gardenroute", lat: -33.96, lng: 22.46 },
  { key: "knysna", name: "Knysna", district: "gardenroute", lat: -34.04, lng: 23.05 },
  { key: "plettenbergbay", name: "Plettenberg Bay", district: "gardenroute", lat: -34.05, lng: 23.37 },
  { key: "oudtshoorn", name: "Oudtshoorn", district: "gardenroute", lat: -33.59, lng: 22.20 },
  { key: "riversdale", name: "Riversdale", district: "gardenroute", lat: -34.09, lng: 21.26 },
  { key: "beaufortwest", name: "Beaufort West", district: "karoo", lat: -32.36, lng: 22.58 },
  { key: "laingsburg", name: "Laingsburg", district: "karoo", lat: -33.20, lng: 20.85 },
  { key: "princealbert", name: "Prince Albert", district: "karoo", lat: -33.22, lng: 22.03 },
  { key: "capetown", name: "Cape Town", district: "capetown", lat: -33.92, lng: 18.42 },
  { key: "bellville", name: "Bellville", district: "capetown", lat: -33.90, lng: 18.63 },
  { key: "somersetwest", name: "Somerset West", district: "capetown", lat: -34.08, lng: 18.85 },
  { key: "simonstown", name: "Simon's Town", district: "capetown", lat: -34.19, lng: 18.43 },
  { key: "houtbay", name: "Hout Bay", district: "capetown", lat: -34.05, lng: 18.35 },
  { key: "atlantis", name: "Atlantis", district: "capetown", lat: -33.57, lng: 18.49 },
];

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearestArea(lat: number, lng: number): Area {
  let best = AREAS[0];
  let bestD = Infinity;
  for (const a of AREAS) {
    const d = distanceKm(lat, lng, a.lat, a.lng);
    if (d < bestD) { bestD = d; best = a; }
  }
  return best;
}

export function nearestNsri(lat: number, lng: number): { nsri: Nsri; km: number } {
  let best = NSRI_STATIONS[0];
  let bestD = Infinity;
  for (const s of NSRI_STATIONS) {
    const d = distanceKm(lat, lng, s.lat, s.lng);
    if (d < bestD) { bestD = d; best = s; }
  }
  return { nsri: best, km: bestD };
}
