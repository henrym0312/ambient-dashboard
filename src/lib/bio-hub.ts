export interface BioHubSnapshot {
  generatedAt: string;
  londonDay: string;
  oura: {
    readiness: number | null;
    sleep: number | null;
    steps: number | null;
    stress: string;
    stressHighMins: number | null;
    battery: number | null;
    sleepHours: number | null;
    history: Array<{
      day: string;
      label: string;
      sleep: number;
      readiness: number;
      hours: number;
      formattedTime: string;
    }>;
  };
  batteries: Record<
    string,
    {
      label: string;
      percent: number | null;
      charging: boolean;
      powerSource?: string | null;
      extra?: Record<string, unknown> | null;
      updatedAt: string;
    }
  >;
  meds: {
    date: string;
    taken: Record<string, string[]>;
  };
  reminders: {
    items: Array<{
      id?: string;
      title: string;
      dueDate?: string | null;
      hasTime?: boolean;
      priority?: number;
      flagged?: boolean;
      list: string;
      notes?: string;
    }>;
    updatedAt: string | null;
  };
  weather: {
    temp: number;
    precipitation: number;
    aqi: number | null;
    weatherCode: number;
    isDay: number;
  } | null;
  nowPlaying: {
    title?: string;
    artist?: string;
    album?: string;
    source?: string;
    isPlaying?: boolean;
    updatedAt?: string;
  } | null;
  finance: {
    gold: {
      goldPerGram: number;
      currentValue: number;
      purchasePrice: number;
      profitLossGbp: number;
      profitLossPct: number;
      isProfit: boolean;
      updatedAt: string;
    } | null;
    fuel?: {
      updatedAt: string | null;
      nearby?: Array<{
        name: string;
        address: string;
        price: number;
        distance: number;
        tripCost: string;
        metrics: Array<{ amount: number; miles: string }>;
        fullTankCost: string;
        fullTankMiles: string;
        wazeUrl: string;
      }>;
    };
  };
}

export function getBioHubConfig(): { baseUrl: string; secret: string | undefined } {
  const baseUrl = (
    process.env.BIO_INGEST_BASE_URL || 'https://henry-bio-os-616955841985.us-central1.run.app'
  ).replace(
    /\/+$/,
    '',
  );
  const secret = process.env.BIO_API_SECRET || process.env.API_SECRET;
  return { baseUrl, secret };
}

export async function fetchBioHubSnapshot(queryParams?: Record<string, string>): Promise<BioHubSnapshot | null> {
  const { baseUrl, secret } = getBioHubConfig();
  if (!secret) return null;

  try {
    const url = new URL(`${baseUrl}/api/ingest/snapshot`);
    if (queryParams) {
      for (const [k, v] of Object.entries(queryParams)) {
        url.searchParams.set(k, v);
      }
    }
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(5500),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as BioHubSnapshot;
  } catch {
    return null;
  }
}

export async function forwardToBioHubBatch(payload: Record<string, unknown>): Promise<boolean> {
  const { baseUrl, secret } = getBioHubConfig();
  if (!secret) return false;
  try {
    const res = await fetch(`${baseUrl}/api/ingest/batch`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5500),
    });
    return res.ok;
  } catch {
    return false;
  }
}
