// Keep the public catalog independent of payment-provider configuration.
// The billing parity test checks both intervals against PLAN_TIERS.
function rate(monthly: number, yearly: number) {
  return { monthly, annual: yearly / 12 };
}

export const LANDING_PRICES = {
  US: {
    region: 'US', currency: 'USD', symbol: '$', locale: 'en-US',
    basic: rate(6, 60), pro: rate(8, 80),
  },
  IN: {
    region: 'IN', currency: 'INR', symbol: '₹', locale: 'en-IN',
    basic: rate(399, 3799), pro: rate(599, 5799),
  },
};

export type PricingData = typeof LANDING_PRICES.US;

export function priceLabel(pricing: PricingData, value: number) {
  return pricing.symbol + value.toLocaleString(pricing.locale, { maximumFractionDigits: 2 });
}
