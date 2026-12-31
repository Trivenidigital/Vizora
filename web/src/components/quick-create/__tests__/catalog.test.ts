import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  asset,
  catalog,
  groceries,
  price,
  restaurants,
  startFlyer,
  validate,
  validPrice,
} from '../catalog';

describe('Quick Create catalog', () => {
  it('includes 30 distinct restaurant and 30 grocery designs', () => {
    expect(restaurants).toHaveLength(30);
    expect(groceries).toHaveLength(30);
    expect(new Set(catalog.map((t) => t.id)).size).toBe(60);
    expect(new Set(catalog.map((t) => t.title)).size).toBe(60);
    expect(restaurants.every((t) => t.industry === 'Restaurant')).toBe(true);
    expect(groceries.every((t) => t.industry === 'Grocery')).toBe(true);
  });
  it.each(catalog)(
    '$id is ready in both markets and ships with photos',
    (template) => {
      const count = template.items.length;
      if (template.layout === 'tiles') expect([2, 3]).toContain(count);
      else if (template.layout === 'menu') expect(count).toBeGreaterThan(1);
      else expect(count).toBe(1);
      for (const currency of ['INR', 'USD'] as const) {
        const flyer = startFlyer(template, 'Store', currency);
        expect(validate(flyer)).toBe('');
        for (const row of flyer.items) {
          expect(
            existsSync(join(__dirname, '../../../../public', asset(row.photo))),
          ).toBe(true);
          expect(price(row, currency)).toMatch(
            currency === 'USD' ? /^\$\d+\.\d{2}/ : /^₹\d+/,
          );
        }
      }
    },
  );
  it('edits never mutate the original or prices in another currency', () => {
    const f = startFlyer(restaurants[0], 'Spice', 'INR');
    f.items[0].prices.INR = '199';
    expect(price(f.items[0], 'INR')).toBe('₹199');
    expect(price(f.items[0], 'USD')).toBe('$14.99');
    expect(restaurants[0].items[0].prices.INR).toBe('249');
  });
  it.each(['0', '-1', '', '1.2.3', '10.100', '3e2', '9999999', 'NaN'])(
    'rejects %s as a price',
    (input) => {
      expect(validPrice(input)).toBe(false);
    },
  );
});
