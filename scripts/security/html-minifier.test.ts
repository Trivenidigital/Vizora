import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const displayRequire = createRequire(path.resolve('display/package.json'));
const HtmlWebpackPlugin = displayRequire('html-webpack-plugin');

// Exercise the same patched plugin and minifier resolution as the display build.
// This catches a CJS/ESM mismatch before it can break every production build.
function processHtml(html: string, minify: boolean) {
  const plugin = new HtmlWebpackPlugin({ inject: false, minify });
  return plugin.postProcessHtml(
    { options: { mode: 'production' } }, html, {}, { headTags: [], bodyTags: [] },
  ) as Promise<string>;
}

test('display minification preserves CSP, script content and deferred loading', async () => {
  const html = `<!DOCTYPE html><html><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'">
    <!-- remove this comment -->
    <script defer src="app.js"></script>
    </head><body><div id="app"> Vizora Display </div>
    <script type="application/json" id="config">{"name":"Café & Grocery","label":"<Menu>"}</script>
    </body></html>`;
  const result = await processHtml(html, true);
  assert.ok(result.length < html.length);
  assert.ok(!result.includes('remove this comment'));
  assert.match(result, /Content-Security-Policy/);
  assert.ok(result.includes("default-src 'self'; script-src 'self'"));
  assert.match(result, /<script defer(?:="defer")? src="app\.js"><\/script>/);
  assert.ok(result.includes('{"name":"Café & Grocery","label":"<Menu>"}'));
});

test('explicitly disabled minification leaves HTML intact', async () => {
  const html = '<html>  <body><!-- keep -->  Vizora  </body></html>';
  assert.equal(await processHtml(html, false), html);
});
