import { test, expect } from '@playwright/test';

test.describe('Homepage before hydration', () => {
  test.use({ javaScriptEnabled: false });

  test('keeps the tour controls disabled until their handlers are ready', async ({ page }) => {
    await page.goto('/');
    const group = page.getByRole('group', { name: 'Explore the 3D demo' });
    await expect(group.getByRole('button', { name: 'Café' })).toBeDisabled();
    await expect(group.getByRole('button', { name: 'Pause motion' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Watch the tour' })).toBeDisabled();
  });
});

test.describe('Vizora homepage', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      if (window.top === window) localStorage.setItem('vizora_cookie_consent', 'essential');
    });
  });

  test('explores the six tour scenes and restores the previous view', async ({ page }) => {
    await page.goto('/');
    const group = page.getByRole('group', { name: 'Explore the 3D demo' });
    const cafe = group.getByRole('button', { name: 'Café' });
    await cafe.click();
    await expect(cafe).toHaveAttribute('aria-pressed', 'true');
    const trigger = page.getByRole('button', { name: 'Watch the tour' });
    await trigger.click();
    const tour = page.getByRole('dialog', { name: 'Guided 3D tour' });
    await expect(tour.getByRole('button', { name: 'Play tour' })).toBeVisible();
    const scenes = [
      'One dashboard',
      'Set the restaurant',
      'Breakfast',
      'The café',
      'Wednesday',
      'Check what played',
    ];
    for (const [i, title] of scenes.entries()) {
      if (i) await page.keyboard.press('ArrowRight');
      await expect(tour.getByRole('heading')).toContainText(title);
      await expect(tour.locator('.view')).toHaveAttribute('data-view', String(i + 4));
    }
    await page.keyboard.press('Escape');
    await expect(tour).toBeHidden();
    await expect(cafe).toHaveAttribute('aria-pressed', 'true');
    await expect(trigger).toBeFocused();
  });

  test('separates location previews, simulates recovery and shows exact billing totals', async ({
    page,
  }) => {
    await page.goto('/');
    const loc = page.getByRole('group', { name: 'Demo location' });
    const time = page.getByRole('group', { name: 'Preview a schedule' });
    for (const [name, slot, expected] of [
      ['Cafés', 'Afternoon', 'Bakery'],
      ['Grocery stores', 'Weekend', 'Weekend deals'],
      ['Restaurants', 'Dinner', 'Dinner menu'],
    ]) {
      await loc.getByRole('button', { name }).click();
      await time.getByRole('button', { name: new RegExp(slot) }).click();
      await expect(page.locator('.screen h3')).toHaveText(expected);
    }
    await page.getByRole('button', { name: 'Simulate an outage' }).click();
    await expect(page.locator('.devices .offline')).toContainText('Café');
    await page.getByRole('button', { name: 'Reconnect café screen' }).click();
    await expect(page.locator('.devices .offline')).toHaveCount(0);
    await page.getByLabel('Currency').selectOption('INR');
    await page.getByRole('button', { name: 'Annual' }).click();
    await expect(page.locator('#pricing .term')).toHaveText([
      /₹3,799 billed annually/,
      /₹5,799 billed annually/,
    ]);
    await page.getByLabel('Currency').selectOption('USD');
    await expect(page.locator('#pricing .term')).toHaveText([
      /\$60 billed annually/,
      /\$80 billed annually/,
    ]);
  });

  test('mobile visitor can explore without WebGL and reach the local login form', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      const native = HTMLCanvasElement.prototype.getContext;
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
        value: function (name: string, ...args: unknown[]) {
          if (name === 'webgl2') return null;
          return Reflect.apply(native, this, [name, ...args]);
        },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Toggle navigation' }).click();
    await page.getByText('Solutions', { exact: true }).first().click();
    await page.getByRole('navigation').getByRole('link', { name: 'Grocery stores' }).click();
    await expect(page.locator('.screen h3')).toHaveText('Citrus sale');
    await expect(page.locator('.static .poster')).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Watch the tour' }).click();
    await page.getByRole('button', { name: 'Next scene' }).click();
    await expect(page.locator('dialog .poster')).toHaveCSS('background-image', /poster5\.webp/);
    await page.getByRole('button', { name: 'Close tour' }).click();
    await page.getByRole('link', { name: 'Log in' }).first().click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  });
});
