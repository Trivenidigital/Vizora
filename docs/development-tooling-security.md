# Development tooling security

Use Node.js 22.13 or later and the pnpm version in `packageManager`. CI audits
the complete lockfile with `pnpm audit --audit-level=low`. Development and
optional dependencies are included. Do not add advisory exclusions to make
the check pass.

## Upgrade decisions

- Nx and its plugins stay aligned on 22.7.12. SWC and its Node loader satisfy
  that release's peer requirements. Vitest is an explicit development
  dependency because pnpm retained an older vulnerable automatically installed
  Nx peer despite a transitive override.
- Electron moves from 28 to 42.11.18 and electron-builder from 24 to 26.18.1.
  The builder's Squirrel Windows peer is explicitly aligned with the builder,
  avoiding an old app-builder-lib tree. Electron's maintained ZIP extractor
  replaces the unpatched extract-zip dependency.
- Overrides select patched transitive releases for archive handling, matching,
  parsing, build servers, serialization and HTML processing. The lockfile
  records exact resolutions. Major changes such as tar 8, glob 15 and
  minimatch 11 require build and packaging verification when updated again.
- html-webpack-plugin's `html-minifier-terser` dependency is aliased to the
  maintained `html-minifier` 5.8.5. This replaces the vulnerable implementation.
  The plugin patch dynamically imports its ESM API, awaits minification inside
  the error handler, and uses `removeDefaultTypeAttributes`. Node 22.13 is the
  replacement's minimum requirement. The display uses the same minification
  behavior in development and production as before.
- The API keeps `isomorphic-dompurify` external. Its jsdom dependency reads a
  packaged stylesheet at runtime, so relocating it inside a webpack bundle
  breaks startup. Sanitization continues to run using the installed package.

The minifier migration follows the maintainer's
[upgrade guide](https://meiert.com/blog/html-minifier-terser-to-html-minifier/).
Remove the plugin patch and alias when upstream adopts a patched minifier and
the compatibility tests pass.

## Verification

Run the full audit, all service and display builds, unit and operations tests,
and both Playwright configurations. `scripts/security/html-minifier.test.ts`
exercises the actual patched display plugin, checking CSP, deferred loading,
embedded JSON and disabled minification. The Electron E2E test pairs a player,
publishes an image and verifies playback after reload. The browser suite covers
the dashboard and Quick Create flows. Local E2E needs PostgreSQL, Redis, S3
storage, the API, realtime service and web app.

Reproduce the audit with `pnpm install --frozen-lockfile && pnpm audit`.
The initial full audit had 263 findings. The remediated lockfile was verified
with zero critical, high, moderate and low findings. Audit results can change
as new advisories are published.
