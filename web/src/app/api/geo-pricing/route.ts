import { NextRequest, NextResponse } from 'next/server';
import { LANDING_PRICES } from '@/lib/landing-prices';

export async function GET(req: NextRequest) {
  const region = req.headers.get('cf-ipcountry') === 'IN' ? 'IN' : 'US';
  return NextResponse.json(LANDING_PRICES[region]);
}
