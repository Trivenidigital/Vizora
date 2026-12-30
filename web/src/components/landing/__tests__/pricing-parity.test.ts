import type { NextRequest } from 'next/server';
import { GET } from '@/app/api/geo-pricing/route';
import { LANDING_PRICES } from '@/lib/landing-prices';
import { PLAN_TIERS } from '../../../../../middleware/src/modules/billing/constants/plans';

jest.mock('next/server', () => ({
  NextResponse: { json: (value: unknown) => ({ json: async () => value }) },
}));

it.each(['US', 'IN'] as const)('matches billing for %s and both periods', async (region) => {
  const request = { headers: new Headers({ 'cf-ipcountry': region }) } as NextRequest;
  const catalog = await (await GET(request)).json();
  expect(catalog).toEqual(LANDING_PRICES[region]);
  for (const tier of ['basic', 'pro'] as const) {
    const rate = PLAN_TIERS[tier].prices[region === 'US' ? 'usd' : 'inr'];
    expect(catalog[tier].monthly * 100).toBe(rate.monthly);
    expect(catalog[tier].annual * 12 * 100).toBeCloseTo(rate.yearly, 6);
  }
});
