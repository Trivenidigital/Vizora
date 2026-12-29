import { _electron as electron, expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const api = 'http://localhost:3000';
const realtime = 'ws://127.0.0.1:3002';

test('a fresh display pairs, displays an uploaded image and restores it after renderer reload', async ({ request }) => {
  const profile = await mkdtemp(path.join(tmpdir(), 'vizora-e2e-'));
  const restrictedRunner = process.platform === 'linux' &&
    process.env.GITHUB_ACTIONS === 'true' && process.env.VIZORA_E2E_NO_USERNS === '1';
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [
      ...(restrictedRunner ? ['--no-sandbox'] : []),
      `--user-data-dir=${profile}`,
      root,
    ],
    env: { ...process.env, NODE_ENV: 'production', DEVICE_TOKEN: '', API_URL: api, REALTIME_URL: realtime },
    timeout: 15000,
  }).catch(async error => {
    await rm(profile, { recursive: true, force: true });
    throw error;
  });
  try {
    const page = await app.firstWindow();
    const pairing = page.locator('#pairing-code');
    await expect(pairing).toHaveText(/^[A-Z0-9]{6}$/);
    const code = await pairing.innerText();
    const id = randomUUID();
    const signup = await request.post(`${api}/api/v1/auth/register`, {
      data: {
        email: `display-${id}@vizora.test`, password: `Test!${id}`,
        firstName: 'Display', lastName: 'Operator', organizationName: `Display ${id}`,
      },
    });
    expect(signup.status()).toBe(201);
    const { cookies } = await request.storageState();
    const cookie = (name: string) => cookies.find(c => c.name === name)?.value ?? '';
    const headers = {
      Authorization: `Bearer ${cookie('vizora_auth_token')}`,
      'X-CSRF-Token': cookie('vizora_csrf_token'),
    };
    const nickname = `Screen ${id}`;
    const paired = await request.post(`${api}/api/v1/devices/pairing/complete`, {
      headers, data: { code, nickname },
    });
    expect(paired.ok()).toBeTruthy();
    await expect(page.locator('#content-screen')).toBeVisible();
    let displayId = '';
    await expect.poll(async () => {
      const res = await request.get(`${api}/api/v1/displays`, { headers });
      const { data } = await res.json();
      const rows = Array.isArray(data) ? data : data.data;
      const display = rows.find((d: { nickname: string }) => d.nickname === nickname);
      displayId = display?.id;
      return display?.status;
    }).toBe('online');
    const uploaded = await request.post(`${api}/api/v1/content/upload`, {
      headers,
      multipart: {
        file: {
          name: 'pixel.png', mimeType: 'image/png',
          buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
        },
      },
    });
    expect(uploaded.status()).toBe(201);
    const { data: { content } } = await uploaded.json();
    const command = await request.post(`${api}/api/v1/fleet/commands`, {
      headers,
      data: {
        command: 'push_content', target: { type: 'device', id: displayId },
        payload: { contentId: content.id, duration: 15 },
      },
    });
    expect(command.ok()).toBeTruthy();
    const image = page.locator('#override-overlay img');
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    await page.reload();
    await expect(image).toHaveJSProperty('naturalWidth', 1);
    await expect(page.locator('#content-screen')).toBeVisible();
    await expect(pairing).toBeHidden();
  } finally {
    await app.close();
    await rm(profile, { recursive: true, force: true });
  }
});
