import { test, expect, readData } from './fixtures/auth.fixture';
import { API, apiSend } from './fixtures/seed';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const path = '/dashboard/templates/quick-create';
const ready = 'canvas[data-state="ready"]';
const { io } = createRequire(join(__dirname, '../web/package.json'))(
  'socket.io-client',
) as typeof import('socket.io-client');

test.describe('Quick Create', () => {
  test('shows all 60 finished previews and filters the two collections', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(90000);
    await page.goto('/dashboard/templates');
    await expect(
      page.getByRole('heading', { name: 'Quick Create' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Browse Library' }),
    ).toHaveCount(0);
    const cards = page.getByRole('link', { name: /^Customize / });
    await expect(cards).toHaveCount(60);
    expect(
      new Set(
        await cards.evaluateAll((links) =>
          links.map((link) => link.getAttribute('href')),
        ),
      ).size,
    ).toBe(60);
    for (let i = 0; i < 60; i += 3) {
      await cards.nth(i).scrollIntoViewIfNeeded();
      await expect(cards.nth(i).locator(ready)).toHaveCount(1);
    }
    await expect(page.locator(ready)).toHaveCount(60);
    const collection = page.getByRole('group', { name: 'Template collection' });
    for (const name of [/Restaurants/, /Grocery/]) {
      await collection.getByRole('button', { name }).click();
      await expect(cards).toHaveCount(30);
    }
    await page.getByLabel('Search flyers').fill('basmati');
    await expect(
      page.getByRole('link', { name: 'Customize Basmati rice' }),
    ).toBeVisible();
    await page.getByLabel('Search flyers').fill('zzzz-no-match');
    await expect(page.getByText(/No matching flyers/)).toBeVisible();
  });

  test('keeps saved designs accessible separately and supports old gallery links', async ({
    authenticatedPage: page,
  }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard\/templates$/);
    await page.getByRole('link', { name: 'Classic library' }).click();
    await expect(
      page.getByRole('heading', { name: 'Classic library' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Your Templates' }).click();
    await page.getByRole('link', { name: 'Quick Create' }).click();
    await expect(page.getByRole('link', { name: /^Customize / })).toHaveCount(
      60,
    );
  });

  test('edits a restaurant special, validates it and saves the full image to Content', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(60000);
    await page.goto('/dashboard/templates');
    await page.getByRole('link', { name: 'Customize Dum biryani' }).click();
    const title = 'Friday family biryani';
    await page.getByLabel('Item name').fill(title);
    const cost = page.getByLabel('Price (₹)');
    await cost.fill('-1');
    await expect(
      page.getByRole('button', { name: 'Save to Content' }),
    ).toBeDisabled();
    await cost.fill('389');
    await page.getByLabel('Currency', { exact: true }).selectOption('USD');
    await expect(page.getByLabel('Price ($)')).toHaveValue('14.99');
    await page.getByLabel('Currency', { exact: true }).selectOption('INR');
    await expect(cost).toHaveValue('389');
    await page.getByRole('button', { name: 'Leaf', exact: true }).click();
    const save = page.getByRole('button', { name: 'Save to Content' });
    const response = page.waitForResponse(
      (res) =>
        res.url().endsWith('/content/upload') &&
        res.request().method() === 'POST',
    );
    await save.click();
    const upload = await response;
    expect(upload.status()).toBe(201);
    const { data } = await upload.json();
    expect(data.content).toMatchObject({
      name: title,
      type: 'image',
      mimeType: 'image/png',
    });
    await expect(
      page.getByRole('button', { name: 'Saved to Content' }),
    ).toBeDisabled();
    await page.getByRole('link', { name: /Open Content/ }).click();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({
      timeout: 15000,
    });
  });

  test('saves an editable multi-product draft and restores its price, photo and format after reload', async ({
    authenticatedPage: page,
  }) => {
    await page.goto(path + '?design=weekly-offers');
    await page.getByLabel('Item 1', { exact: true }).fill('Sona masoori');
    await page.getByLabel('Price (₹)').first().fill('445');
    await page.getByRole('button', { name: 'Poster', exact: true }).click();
    await page
      .getByLabel('Upload photo 1')
      .setInputFiles(join(__dirname, '../web/public/quick-create/rice.webp'));
    await expect(page.getByLabel('Product photo').first()).toHaveValue(
      'custom',
    );
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText(/Draft saved on this browser/)).toBeVisible();
    await page.goto(path);
    await page.getByRole('button', { name: /Drafts/ }).click();
    await page.getByRole('link', { name: 'Resume Weekly offers' }).click();
    await expect(page.getByLabel('Item 1', { exact: true })).toHaveValue(
      'Sona masoori',
    );
    await page.reload();
    await expect(page.getByLabel('Item 1', { exact: true })).toHaveValue(
      'Sona masoori',
    );
    await expect(page.getByLabel('Price (₹)').first()).toHaveValue('445');
    await expect(page.getByLabel('Product photo').first()).toHaveValue(
      'custom',
    );
    await expect(page.locator(ready)).toHaveAttribute('height', '1920');
  });

  test('a paired player receives the grocery flyer and can fetch the saved PNG', async ({
    authenticatedPage: page,
    token,
  }) => {
    test.setTimeout(60000);
    const start = await page.request.post(API + '/devices/pairing/request', {
      data: { deviceIdentifier: 'quick-create-' + Date.now() },
    });
    expect(start.ok()).toBeTruthy();
    const { code } = await readData<{ code: string }>(start);
    const linked = await apiSend(
      page,
      token,
      'POST',
      '/devices/pairing/complete',
      { code, nickname: 'Quick Create TV' },
    );
    expect(linked.ok()).toBeTruthy();
    const status = await page.request.get(
      API + '/devices/pairing/status/' + code,
    );
    const paired = await readData<{ deviceToken: string; deviceId: string }>(
      status,
    );
    const socket = io('http://localhost:3002', {
      auth: { token: paired.deviceToken, capabilities: ['deliveryAck'] },
      transports: ['websocket'],
      reconnection: false,
    });
    const files: string[] = [];
    socket.on(
      'command',
      (
        command: { type: string; payload: { content: { id: string } } },
        ack?: (value: { ok: boolean }) => void,
      ) => {
        if (command.type === 'push_content')
          files.push(command.payload.content.id);
        ack?.({ ok: true });
      },
    );
    try {
      await expect
        .poll(
          async () => {
            const display = await page.request.get(
              API + '/displays/' + paired.deviceId,
              { headers: { Authorization: 'Bearer ' + token } },
            );
            return (await readData<{ status: string }>(display)).status;
          },
          { timeout: 15000 },
        )
        .toBe('online');
      await page.goto(path + '?design=basmati');
      await page.getByRole('button', { name: 'Push to screens' }).click();
      await page.getByRole('checkbox', { name: 'Quick Create TV' }).check();
      await page.getByRole('button', { name: 'Push to 1 Screen' }).click();
      await expect(page.getByText(/Sent to 1 screen/)).toBeVisible({
        timeout: 15000,
      });
      expect(files).toHaveLength(1);
      const image = await page.request.get(
        API + '/device-content/' + files[0] + '/file',
        { headers: { Authorization: 'Bearer ' + paired.deviceToken } },
      );
      expect(image.status()).toBe(200);
      expect((await image.body()).subarray(1, 4).toString()).toBe('PNG');
    } finally {
      socket.disconnect();
    }
  });

  test('downloads real TV, portrait and square PNGs from a mobile menu', async ({
    authenticatedPage: page,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(path + '?design=daily-menu');
    await page.getByRole('button', { name: 'Remove Veg thali' }).click();
    await expect(page.getByLabel('Price (₹)')).toHaveCount(3);
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByLabel('Price (₹)')).toHaveCount(4);
    for (const [button, w, h] of [
      ['TV', 1920, 1080],
      ['Poster', 1080, 1920],
      ['Square', 1080, 1080],
    ] as const) {
      await page.getByRole('button', { name: button, exact: true }).click();
      await expect(page.locator(ready)).toHaveAttribute('height', String(h));
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download PNG' }).click();
      const file = await pending;
      const bytes = await readFile(await file.path());
      expect(bytes.subarray(1, 4).toString()).toBe('PNG');
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([w, h]);
      expect(bytes.length).toBeGreaterThan(30000);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(375);
    }
  });
});
