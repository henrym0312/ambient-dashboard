import { NextRequest, NextResponse } from 'next/server';
import { isAuthorised } from '@/lib/api-auth';
import { fetchBioHubSnapshot } from '@/lib/bio-hub';

const PURCHASE_PRICE = 385.00;
const PURE_GOLD_WEIGHT_G = 3.66;
const GRAMS_PER_TROY_OUNCE = 31.1034768;

interface CoinbaseSpotResponse {
  data: {
    amount: string;
  };
}

export async function GET(req: NextRequest) {
  if (!isAuthorised(req)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const hub = await fetchBioHubSnapshot();
  const g = hub?.finance?.gold;
  if (g) {
    return NextResponse.json(
      {
        goldPerGram: g.goldPerGram,
        currentValue: g.currentValue,
        profitLossGbp: g.profitLossGbp,
        profitLossPct: g.profitLossPct,
        isProfit: g.isProfit,
        updatedAt: g.updatedAt,
        source: 'bio-hub',
      },
      { headers: { 'Cache-Control': 's-maxage=900, stale-while-revalidate=60' } }
    );
  }

  try {
    const res = await fetch('https://api.coinbase.com/v2/prices/PAXG-GBP/spot', { cache: 'no-store' });
    if (!res.ok) throw new Error(`Coinbase HTTP ${res.status}`);

    const json = (await res.json()) as CoinbaseSpotResponse;
    const spotGbpPerOz = parseFloat(json.data.amount);
    const goldPerGram = spotGbpPerOz / GRAMS_PER_TROY_OUNCE;

    const currentValue = goldPerGram * PURE_GOLD_WEIGHT_G;
    const profitLossGbp = currentValue - PURCHASE_PRICE;
    const profitLossPct = (profitLossGbp / PURCHASE_PRICE) * 100;

    return NextResponse.json(
      {
        goldPerGram: Number(goldPerGram.toFixed(2)),
        currentValue: Number(currentValue.toFixed(2)),
        profitLossGbp: Number(profitLossGbp.toFixed(2)),
        profitLossPct: Number(profitLossPct.toFixed(2)),
        isProfit: profitLossGbp >= 0,
        updatedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 's-maxage=900, stale-while-revalidate=60' } }
    );
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : undefined;
    return NextResponse.json({ error: 'Failed to fetch gold spot price', detail }, { status: 502 });
  }
}
