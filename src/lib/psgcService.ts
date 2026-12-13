export interface PsgcProvince {
  code: string;
  name: string;
}

export interface PsgcCity {
  code: string;
  name: string;
}

export interface PsgcData {
  provinces: PsgcProvince[];
  citiesByProvince: Record<string, PsgcCity[]>;
  barangaysByCity: Record<string, string[]>;
}

let cachedPsgc: PsgcData | null = null;
let loadAttempted = false;
let inFlightLoad: Promise<PsgcData | null> | null = null;

/** Load official PSA PSGC data once and cache in memory. Returns null if unavailable. */
export async function loadPsgcData(): Promise<PsgcData | null> {
  if (cachedPsgc) return cachedPsgc;
  if (loadAttempted && !inFlightLoad) return null;
  if (inFlightLoad) return inFlightLoad;

  inFlightLoad = (async () => {
    loadAttempted = true;
    try {
      const res = await fetch('/data/psgc.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as PsgcData;
      if (!json || !Array.isArray(json.provinces) || !json.citiesByProvince || !json.barangaysByCity) {
        throw new Error('Invalid PSGC data format');
      }
      cachedPsgc = json;
      return cachedPsgc;
    } catch (err) {
      console.warn('[psgcService] Could not load PSGC data, falling back to text fields:', err);
      return null;
    } finally {
      inFlightLoad = null;
    }
  })();

  return inFlightLoad;
}

export function findProvinceByName(data: PsgcData, name: string): PsgcProvince | undefined {
  const norm = name.trim().toLowerCase();
  if (!norm) return undefined;
  return data.provinces.find((p) => p.name.toLowerCase() === norm);
}

export function getCitiesForProvince(data: PsgcData, provinceName: string): PsgcCity[] {
  const prov = findProvinceByName(data, provinceName);
  if (!prov) return [];
  return data.citiesByProvince[prov.code] || [];
}

export function findCityByName(data: PsgcData, provinceName: string, cityName: string): PsgcCity | undefined {
  const norm = cityName.trim().toLowerCase();
  if (!norm) return undefined;
  return getCitiesForProvince(data, provinceName).find((c) => c.name.toLowerCase() === norm);
}

export function getBarangaysForCity(data: PsgcData, provinceName: string, cityName: string): string[] {
  const city = findCityByName(data, provinceName, cityName);
  if (!city) return [];
  return data.barangaysByCity[city.code] || [];
}
