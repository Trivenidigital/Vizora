import { render, screen } from '@testing-library/react';

import PricingSection, { annualSavingPercent } from '../PricingSection';
import type { PricingData } from '../PricingSection';

import { LANDING_PRICES } from '@/lib/landing-prices';

const { US: USD, IN: INR } = LANDING_PRICES;

const BASIC_WINS: PricingData = {
  region: 'US',
  currency: 'USD',
  symbol: '$',
  basic: { monthly: 10, annual: 5 },
  pro: { monthly: 10, annual: 8 },
  locale: 'en-US',
};

const pct = (annual: number, monthly: number) => Math.round((1 - annual / monthly) * 100);

describe('annualSavingPercent', () => {
  it('compares annual savings for both currencies before display rounding', () => {
    expect(annualSavingPercent(USD)).toBe(17);
    expect(annualSavingPercent(INR)).toBe(21);
  });

  it('takes BASIC when basic is the better tier, so it is a maximum not an index', () => {
    expect(pct(5, 10)).toBe(50);
    expect(pct(8, 10)).toBe(20);
    expect(annualSavingPercent(BASIC_WINS)).toBe(50);
  });

  it('claims nothing when there is no pricing to claim it from', () => {
    expect(annualSavingPercent(null)).toBeNull();
  });

  it('claims nothing rather than dividing by a zero monthly', () => {
    const free: PricingData = { ...USD, basic: { monthly: 0, annual: 0 }, pro: { monthly: 0, annual: 0 } };
    expect(annualSavingPercent(free)).toBeNull();
  });

  it('claims nothing when annual is not actually cheaper', () => {
    const flat: PricingData = { ...USD, basic: { monthly: 8, annual: 8 }, pro: { monthly: 10, annual: 12 } };
    expect(annualSavingPercent(flat)).toBeNull();
  });

  it('ignores a tier with no saving and still reports the one that has it', () => {
    const mixed: PricingData = { ...USD, basic: { monthly: 8, annual: 8 }, pro: { monthly: 10, annual: 7 } };
    expect(annualSavingPercent(mixed)).toBe(30);
  });
});

describe('the rendered badge matches the data it was computed from', () => {
  const noop = () => {};

  it('reads 17% for a US visitor', () => {
    render(
      <PricingSection billingCycle="monthly" setBillingCycle={noop} pricing={USD} setPricing={noop} />,
    );
    expect(screen.getByText(`Save up to ${annualSavingPercent(USD)}%`)).toBeInTheDocument();
    expect(screen.getByText('Save up to 17%')).toBeInTheDocument();
  });

  it('reads 21% for an India visitor', () => {
    render(
      <PricingSection billingCycle="monthly" setBillingCycle={noop} pricing={INR} setPricing={noop} />,
    );
    expect(screen.getByText(`Save up to ${annualSavingPercent(INR)}%`)).toBeInTheDocument();
    expect(screen.getByText('Save up to 21%')).toBeInTheDocument();
  });

  it('renders NO badge before the pricing arrives, rather than a zero', () => {
    render(
      <PricingSection billingCycle="monthly" setBillingCycle={noop} pricing={null} setPricing={noop} />,
    );
    // Prove the component rendered before trusting three absences: all three
    // would pass just as happily against an empty tree.
    expect(screen.getByRole('button', { name: /Annual/ })).toBeInTheDocument();
    expect(screen.queryByText(/Save up to/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Save 0%/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('never shows the old hardcoded claim', () => {
    render(
      <PricingSection billingCycle="monthly" setBillingCycle={noop} pricing={USD} setPricing={noop} />,
    );
    expect(screen.queryByText('Save 20%')).not.toBeInTheDocument();
  });
});
