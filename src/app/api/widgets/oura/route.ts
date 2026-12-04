import { NextRequest, NextResponse } from 'next/server';
import { isAuthorised, kvGet, kvSet } from '@/lib/api-auth';
import { fetchBioHubSnapshot } from '@/lib/bio-hub';

interface OuraTokens {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

interface OuraTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface OuraScoreRecord {
  score?: number | null;
}

interface OuraSleepPeriod {
  day?: string;
  type?: string;
  total_sleep_duration?: number | null;
}

interface OuraActivityRecord {
  steps?: number | null;
}

interface OuraStressRecord {
  stress_high?: number | null;
}

interface OuraCollectionResponse<T> {
  data?: T[];
}

async function fetchOuraCollection<T>(url: string, headers: HeadersInit): Promise<OuraCollectionResponse<T>> {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return {};
    return (await res.json()) as OuraCollectionResponse<T>;
  } catch {
    return {};
  }
}

async function getValidOuraToken(): Promise<string> {
  const stored = await kvGet<OuraTokens>('oura_tokens');
  if (!stored || !stored.refresh_token) {
    throw new Error('No oura_tokens found in Redis; log in at /api/oura/login first');
  }

  if (stored.access_token && Date.now() < stored.expires_at) {
    return stored.access_token;
  }

  const res = await fetch('https://api.ouraring.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: stored.refresh_token,
      client_id: process.env.OURA_CLIENT_ID || '',
      client_secret: process.env.OURA_CLIENT_SECRET || '',
    }),
  });

  const text = await res.text();
  if (!res.ok) throw new Error(`Oura OAuth HTTP ${res.status}: ${text.slice(0, 150)}`);
  const data = JSON.parse(text) as OuraTokenResponse;

  await kvSet('oura_tokens', {
    access_token: data.access_token,
    refresh_token: data.refresh_token || stored.refresh_token,
    expires_at: Date.now() + (data.expires_in || 86400) * 1000 - 300000,
  });

  return data.access_token;
}

export async function GET(req: NextRequest) {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const hub = await fetchBioHubSnapshot();
  if (hub?.oura && (hub.oura.readiness != null || hub.oura.sleep != null)) {
    const o = hub.oura;
    let sleepDur = '--';
    if (o.sleepHours != null && o.sleepHours > 0) {
      const totalMins = Math.round(o.sleepHours * 60);
      sleepDur = `${Math.floor(totalMins / 60)}h ${totalMins % 60}m`;
    }
    return NextResponse.json(
      {
        readiness: o.readiness ?? '--',
        sleepScore: o.sleep ?? '--',
        sleepDur,
        steps: o.steps ?? '--',
        stress: o.stressHighMins ?? '--',
        updatedAt: hub.generatedAt,
        source: 'bio-hub',
      },
      { headers: { 'Cache-Control': 's-maxage=600, stale-while-revalidate=60' } }
    );
  }

  try {
    const token = await getValidOuraToken();
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
    const noonUtc = new Date(`${todayStr}T12:00:00Z`);
    const yestStr = new Date(noonUtc.getTime() - 86_400_000).toISOString().slice(0, 10);
    const tomorrowStr = new Date(noonUtc.getTime() + 86_400_000).toISOString().slice(0, 10);
    const headers = {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'AmbientDashboard/1.0',
    };

    const [rdyRes, slpRes, prdRes, actRes, strRes] = await Promise.all([
      fetchOuraCollection<OuraScoreRecord>(`https://api.ouraring.com/v2/usercollection/daily_readiness?start_date=${todayStr}&end_date=${todayStr}`, headers),
      fetchOuraCollection<OuraScoreRecord>(`https://api.ouraring.com/v2/usercollection/daily_sleep?start_date=${todayStr}&end_date=${todayStr}`, headers),
      fetchOuraCollection<OuraSleepPeriod>(`https://api.ouraring.com/v2/usercollection/sleep?start_date=${yestStr}&end_date=${tomorrowStr}`, headers),
      fetchOuraCollection<OuraActivityRecord>(`https://api.ouraring.com/v2/usercollection/daily_activity?start_date=${todayStr}&end_date=${todayStr}`, headers),
      fetchOuraCollection<OuraStressRecord>(`https://api.ouraring.com/v2/usercollection/daily_stress?start_date=${todayStr}&end_date=${todayStr}`, headers),
    ]);

    const readiness = rdyRes.data?.length ? rdyRes.data[rdyRes.data.length - 1].score ?? '--' : '--';
    const sleepScore = slpRes.data?.length ? slpRes.data[slpRes.data.length - 1].score ?? '--' : '--';
    const steps = actRes.data?.length ? actRes.data[actRes.data.length - 1].steps ?? '--' : '--';

    let stress: number | string = '--';
    if (strRes.data?.length) {
      const sVal = strRes.data[strRes.data.length - 1].stress_high;
      if (sVal != null && !Number.isNaN(Number(sVal))) {
        stress = Math.round(Number(sVal) / 60);
      }
    }

    let sleepDur = '--';
    if (prdRes.data?.length) {
      const todayLong = prdRes.data.filter((s) => s.day === todayStr && s.type === 'long_sleep').pop();
      const anyLong = prdRes.data.filter((s) => s.type === 'long_sleep').pop();
      const mainSleep = todayLong || anyLong || prdRes.data[prdRes.data.length - 1];
      if (mainSleep?.total_sleep_duration != null && mainSleep.total_sleep_duration > 0) {
        const totalMins = Math.round(mainSleep.total_sleep_duration / 60);
        const hrs = Math.floor(totalMins / 60);
        const mins = totalMins % 60;
        sleepDur = `${hrs}h ${mins}m`;
      }
    }

    return NextResponse.json(
      { readiness, sleepScore, sleepDur, steps, stress, updatedAt: new Date().toISOString() },
      { headers: { 'Cache-Control': 's-maxage=600, stale-while-revalidate=60' } }
    );
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : undefined;
    return NextResponse.json({ error: 'Oura query failed', detail }, { status: 500 });
  }
}
