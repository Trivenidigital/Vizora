import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8');
}

function readCiJobBlock(workflow: string, jobName: string): string {
  const match = workflow.match(
    new RegExp(`\\r?\\n  ${jobName}:\\r?\\n[\\s\\S]*?(?=\\r?\\n  [A-Za-z0-9_-]+:\\r?\\n|$)`),
  );

  assert.ok(match, `Expected CI job "${jobName}" to exist`);
  return match[0];
}

test('critical-path smoke probes the realtime gateway prefixed health endpoint', () => {
  const smokeScript = readRepoFile('scripts/smoke/api-critical-path.sh');

  assert.match(
    smokeScript,
    /probe_status "Realtime health" "200" "\$RT_BASE\/api\/health"/,
  );
  assert.doesNotMatch(smokeScript, /\$RT_BASE\/health"/);
});

test('customer-critical Playwright helper preflights required local services', () => {
  const helper = readRepoFile('scripts/smoke/playwright-customer-critical.mjs');

  for (const port of [3000, 3001, 3002]) {
    assert.match(helper, new RegExp(`requirePort\\([^\\)]*${port}`));
  }

  assert.match(helper, /e2e-tests\/01-auth\.spec\.ts/);
  assert.match(helper, /e2e-tests\/03-displays\.spec\.ts/);
  assert.match(helper, /e2e-tests\/04-content\.spec\.ts/);
  assert.match(helper, /e2e-tests\/05-playlists\.spec\.ts/);
  assert.match(helper, /e2e-tests\/06-schedules\.spec\.ts/);
  assert.match(helper, /e2e-tests\/15-comprehensive-integration\.spec\.ts/);
  assert.match(helper, /e2e-tests\/21-notifications\.spec\.ts/);
  assert.doesNotMatch(helper, /e2e-tests\/16-billing\.spec\.ts/);
  assert.doesNotMatch(helper, /docker compose|docker-compose|pm2 reload|ssh root@/);
});

test('customer-critical Playwright helper invokes Playwright without shell shims', async () => {
  const helper = (await import(
    pathToFileURL(join(repoRoot, 'scripts/smoke/playwright-customer-critical.mjs')).href
  )) as {
    buildPlaywrightCommand: (args: string[]) => {
      executable: string;
      args: string[];
    };
  };

  const command = helper.buildPlaywrightCommand(['--reporter=list']);

  assert.equal(command.executable, process.execPath);
  assert.match(command.args[0], /@playwright[\\/]test[\\/]cli\.js$/);
  assert.deepEqual(command.args.slice(1, 4), [
    'test',
    'e2e-tests/01-auth.spec.ts',
    'e2e-tests/03-displays.spec.ts',
  ]);
  assert.equal(command.args.at(-1), '--reporter=list');
  assert.doesNotMatch(command.executable, /bash|npx/i);
  assert.doesNotMatch(command.args.join(' '), /npx\.cmd|bash scripts/);

  const version = spawnSync(command.executable, [command.args[0], '--version'], {
    encoding: 'utf8',
  });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /Version \d+\.\d+\.\d+/);
});

test('package.json exposes the customer-critical Playwright helper', () => {
  const pkg = JSON.parse(readRepoFile('package.json')) as {
    scripts?: Record<string, string>;
  };

  assert.equal(
    pkg.scripts?.['e2e:customer-critical'],
    'node scripts/smoke/playwright-customer-critical.mjs',
  );
});

test('first-customer runbook points browser smoke at the preflighted Playwright helper', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /pnpm e2e:customer-critical/);
  assert.doesNotMatch(runbook, /npx playwright test --reporter=list/);
  assert.match(runbook, /requires middleware :3000, web :3001, and realtime :3002/i);
});

test('first-customer runbook documents the realtime prefixed health endpoint', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /http:\/\/localhost:3002\/api\/health/);
  assert.doesNotMatch(runbook, /localhost:3002\/health/);
});

test('first-customer runbook uses current C-series launch gates without stale May target dates', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /^### .*C1 .* SMTP \/ Resend/m);
  assert.match(runbook, /^### .*C2 .* organization provisioned/m);
  assert.match(runbook, /^### .*C3 .* Real-device walkthrough/m);
  assert.match(runbook, /^### .*C4 .* go-live smoke/m);
  assert.match(runbook, /Launch date: operator-confirmed/);
  assert.doesNotMatch(runbook, /2026-05-1[0-9]/);
  assert.doesNotMatch(runbook, /B5\/B6\/B7/);
  assert.doesNotMatch(runbook, /B16/);
});

test('first-customer runbook avoids inline SSH output reads on Windows/Codex path', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /redirect SSH output to a local \.ssh_.*\.txt file/i);
  assert.match(runbook, /read that file as a separate step/i);
  assert.doesNotMatch(runbook, /^cat \.ssh_/m);
});

test('gitignore protects SSH output files captured by operator runbooks', () => {
  const gitignore = readRepoFile('.gitignore');

  assert.match(gitignore, /^\.ssh_\*\.txt$/m);
});

test('.env.example documents customer-1 email readiness variables', () => {
  const envExample = readRepoFile('.env.example');

  for (const name of [
    'APP_URL',
    'WEB_URL',
    'FRONTEND_URL',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'SMTP_TO',
    'OPS_ALERT_EMAIL',
    'EMAIL_FROM',
    'LIFECYCLE_LIVE',
    'LIFECYCLE_TEST_EMAILS',
  ]) {
    assert.match(envExample, new RegExp(`^${name}=`, 'm'), `${name} is documented`);
  }

  assert.match(envExample, /SMTP_PASSWORD.*legacy alias/i);
  assert.match(envExample, /EMAIL_FROM=.*noreply@mail\.vizora\.cloud/);
});

test('.env.example documents external heartbeat fail pings', () => {
  const envExample = readRepoFile('.env.example');
  const alerting = readRepoFile('scripts/ops/lib/alerting.ts');

  assert.match(envExample, /^HEALTHCHECKS_HEALTH_GUARDIAN_URL=/m);
  assert.match(envExample, /\/fail/);
  assert.match(envExample, /ran but issues remain/i);
  assert.match(alerting, /\$\{pingUrl\}\/fail/);
});

test('first-customer C1 runbook verifies email app URL env', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /\^APP_URL\|\^WEB_URL/);
  assert.match(runbook, /Verify all of: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, and APP_URL or WEB_URL/);
  assert.match(runbook, /email links do not point at localhost/i);
});

test('email readiness helper validates C1 SMTP config without sending by default', async () => {
  const helperSource = readRepoFile('scripts/smoke/email-readiness.mjs');
  assert.match(helperSource, /import ['"]dotenv\/config['"]/);

  const helper = (await import(
    pathToFileURL(join(repoRoot, 'scripts/smoke/email-readiness.mjs')).href
  )) as {
    buildEmailReadinessPlan: (input: {
      env: Record<string, string | undefined>;
      args: string[];
    }) => {
      ok: boolean;
      mode: 'check' | 'verify-smtp' | 'send';
      errors: string[];
      warnings: string[];
      shouldSend: boolean;
      shouldVerifySmtp: boolean;
      to: string | null;
    };
  };

  const env = {
    NODE_ENV: 'production',
    SMTP_HOST: 'smtp.resend.com',
    SMTP_PORT: '587',
    SMTP_USER: 'resend',
    SMTP_PASS: 'secret',
    EMAIL_FROM: 'Vizora <noreply@mail.vizora.cloud>',
    APP_URL: 'https://vizora.cloud',
    SMTP_TO: 'ops@example.com',
  };

  const checkOnly = helper.buildEmailReadinessPlan({ env, args: ['--production'] });
  assert.equal(checkOnly.ok, true);
  assert.equal(checkOnly.mode, 'check');
  assert.equal(checkOnly.shouldSend, false);
  assert.equal(checkOnly.shouldVerifySmtp, false);

  const separatorCheck = helper.buildEmailReadinessPlan({ env, args: ['--', '--production'] });
  assert.equal(separatorCheck.ok, true);
  assert.equal(separatorCheck.mode, 'check');
  assert.equal(separatorCheck.shouldSend, false);

  const missing = helper.buildEmailReadinessPlan({
    env: { NODE_ENV: 'production', SMTP_HOST: 'smtp.resend.com' },
    args: ['--production'],
  });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join('\n'), /SMTP_PASS/);
  assert.match(missing.errors.join('\n'), /EMAIL_FROM/);
  assert.match(missing.errors.join('\n'), /APP_URL or WEB_URL/);

  const blockedSend = helper.buildEmailReadinessPlan({
    env,
    args: ['--production', '--send', '--to', 'ops@example.com'],
  });
  assert.equal(blockedSend.ok, false);
  assert.equal(blockedSend.shouldSend, false);
  assert.match(blockedSend.errors.join('\n'), /EMAIL_READINESS_ALLOW_SEND=true/);

  const blockedNetworkVerify = helper.buildEmailReadinessPlan({
    env,
    args: ['--production', '--verify-smtp'],
  });
  assert.equal(blockedNetworkVerify.ok, false);
  assert.equal(blockedNetworkVerify.shouldVerifySmtp, false);
  assert.match(blockedNetworkVerify.errors.join('\n'), /EMAIL_READINESS_ALLOW_NETWORK=true/);

  const localhostUrl = helper.buildEmailReadinessPlan({
    env: { ...env, APP_URL: 'http://[::1]:3001' },
    args: ['--production'],
  });
  assert.equal(localhostUrl.ok, false);
  assert.match(localhostUrl.errors.join('\n'), /must use https in production/);
  assert.match(localhostUrl.errors.join('\n'), /must not point at localhost in production/);

  const deceptiveSender = helper.buildEmailReadinessPlan({
    env: { ...env, EMAIL_FROM: 'Vizora <noreply@mail.vizora.cloud.evil.example>' },
    args: ['--production'],
  });
  assert.equal(deceptiveSender.ok, true);
  assert.match(deceptiveSender.warnings.join('\n'), /verified mail\.vizora\.cloud domain/);

  const allowedSend = helper.buildEmailReadinessPlan({
    env: { ...env, EMAIL_READINESS_ALLOW_SEND: 'true' },
    args: ['--production', '--send', '--to', 'ops@example.com'],
  });
  assert.equal(allowedSend.ok, true);
  assert.equal(allowedSend.mode, 'send');
  assert.equal(allowedSend.shouldSend, true);
  assert.equal(allowedSend.to, 'ops@example.com');
});

test('package.json exposes email readiness smoke helper', () => {
  const pkg = JSON.parse(readRepoFile('package.json')) as {
    scripts?: Record<string, string>;
  };

  assert.equal(
    pkg.scripts?.['smoke:email-readiness'],
    'node scripts/smoke/email-readiness.mjs',
  );
});

test('first-customer C1 runbook uses explicit email readiness helper for test sends', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.match(runbook, /ssh root@vizora\.cloud 'cd \/opt\/vizora\/app && pnpm smoke:email-readiness --production'/);
  assert.match(runbook, /EMAIL_READINESS_ALLOW_NETWORK=true pnpm smoke:email-readiness --production --verify-smtp/);
  assert.match(runbook, /EMAIL_READINESS_ALLOW_SEND=true pnpm smoke:email-readiness --production --send --to <your-real-email>/);
  assert.match(runbook, /\.ssh_email_readiness_check\.txt/);
  assert.match(runbook, /\.ssh_email_readiness_smtp\.txt/);
  assert.match(runbook, /\.ssh_email_readiness_send\.txt/);
  assert.doesNotMatch(runbook, /smoke:email-readiness -- --/);
  assert.doesNotMatch(runbook, /Then trigger a real welcome email/);
});

test('first-customer runbook points C4 evidence at reusable go-live smoke template', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');
  const backlog = readRepoFile('backlog.md');

  assert.match(runbook, /customer-1-go-live-smoke-template\.md/);
  assert.match(runbook, /customer-1-go-live-smoke-\{DATE\}\.md/);
  assert.match(backlog, /customer-1-go-live-smoke-template\.md/);
});

test('customer-1 go-live smoke template captures C1-C4 launch evidence safely', () => {
  const template = readRepoFile('docs/runbooks/customer-1-go-live-smoke-template.md');

  for (const label of ['C1', 'C2', 'C3', 'C4']) {
    assert.match(template, new RegExp(`\\b${label}\\b`));
  }

  assert.match(template, /GO\/NO-GO/);
  assert.match(template, /origin\/main SHA/);
  assert.match(template, /production SHA/);
  assert.match(template, /pnpm smoke:email-readiness --production/);
  assert.match(template, /EMAIL_READINESS_ALLOW_SEND=true/);
  assert.match(template, /api-critical-path\.sh/);
  assert.match(template, /pnpm e2e:customer-critical/);
  assert.match(template, /real-device walkthrough/i);
  assert.match(template, /welcome email/i);
  assert.match(template, /\.ssh_email_readiness_check\.txt/);
  assert.match(template, /\.ssh_go_live_smoke\.txt/);
  assert.match(template, /no production env changes/i);
  assert.doesNotMatch(template, /^cat \.ssh_/m);
  assert.doesNotMatch(template, /B16|2026-05-1[0-9]/);
});

test('first-customer C4 runbook avoids stale fixed unit-test counts', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');

  assert.doesNotMatch(runbook, /2335\/2367|212\/212|864\/864/);
  assert.match(runbook, /record current pass\/fail totals/i);
  assert.match(runbook, /do not rely on historical counts/i);
  assert.match(runbook, /higher totals with zero failures/i);
  assert.match(runbook, /investigate lower totals/i);
});

test('first-customer runbook does not require nonexistent email verification flow', () => {
  const runbook = readRepoFile('docs/runbooks/first-customer-onboarding.md');
  const schema = readRepoFile('packages/database/prisma/schema.prisma');

  // This should trip when B5 eventually lands, forcing the launch runbook to be
  // updated alongside the real email-verification schema/flow.
  assert.doesNotMatch(schema, /emailVerified|emailVerifiedAt|verificationToken/);
  assert.match(runbook, /welcome email/i);
  assert.match(runbook, /Email verification flow remains deferred/i);
  assert.doesNotMatch(runbook, /email verify/i);
  assert.doesNotMatch(runbook, /verif\w*\s+link/i);
});

test('backlog uses current customer-1 C-series launch gate truth', () => {
  const backlog = readRepoFile('backlog.md');

  assert.match(backlog, /Customer-1 launch date:\*\* operator-confirmed/i);
  assert.match(backlog, /## P0 .*customer-1 \(operator-gated launch\)/i);
  assert.match(
    backlog,
    /\|\s*\*\*C4\*\*\s*\|\s*\*\*Final go-live smoke test on prod\*\*/,
  );
  assert.doesNotMatch(backlog, /Customer-1 launch target:\*\* 2026-05-13/);
  assert.doesNotMatch(backlog, /\|\s*\*\*C4\*\*\s*\|\s*B16/);
  assert.doesNotMatch(
    backlog,
    /Remaining P0s are config-only: SMTP setup, Stripe\/Razorpay keys, final smoke test/,
  );
  assert.doesNotMatch(
    backlog,
    /WEEK 1 \(NOW\):\s+P0 Blockers .*SMTP, Billing, Smoke Test/,
  );
  assert.match(
    backlog,
    /Customer-1 remaining gates: C1 SMTP\/Resend verification\/test send plus public email-link URL \(`APP_URL` or `WEB_URL`\), C2 customer-1 org provisioning, C3 real-device walkthrough, C4 final go-live smoke\./,
  );
});

for (const [service, endpoint] of [
  ['realtime', 'http://127.0.0.1:3002/api/health'],
  ['middleware', 'http://127.0.0.1:3000/api/v1/health'],
  ['web', 'http://127.0.0.1:3001/login'],
] as const) {
  test(`${service} Docker healthcheck probes the expected local endpoint`, () => {
    const directives = readRepoFile(`docker/Dockerfile.${service}`)
      .split(/\r?\n/)
      .filter(line => /^\s*HEALTHCHECK\s/i.test(line));

    assert.equal(directives.length, 1);
    // Only the actual probe counts. A URL in a comment cannot satisfy the gate.
    assert.deepEqual(directives[0].match(/https?:\/\/[^'"\s]+/g), [endpoint]);
  });
}

test('Docker README documents current app service health endpoints', () => {
  const readme = readRepoFile('docker/README.md');

  assert.match(readme, /curl http:\/\/localhost:3000\/api\/v1\/health/);
  assert.match(readme, /curl http:\/\/localhost:3002\/api\/health/);
  assert.match(readme, /curl http:\/\/localhost:3001\r?\n/);
  assert.doesNotMatch(readme, /localhost:3000\/api\/health/);
  assert.doesNotMatch(readme, /localhost:3001\/api\/health/);
});

test('Docker README preserves realtime single-instance guidance', () => {
  const readme = readRepoFile('docker/README.md');

  assert.match(readme, /Realtime gateway[^\r\n]+MUST stay single-instance/i);
  assert.doesNotMatch(readme, /--scale realtime=2/);
});

test('Docker README does not present PM2 app services as compose services', () => {
  const readme = readRepoFile('docker/README.md');

  assert.match(readme, /docker-compose\.yml starts infrastructure/i);
  assert.match(readme, /application services run under PM2/i);
  assert.doesNotMatch(readme, /docker exec vizora-middleware/);
  assert.doesNotMatch(readme, /docker-compose logs -f middleware/);
  assert.doesNotMatch(readme, /--scale middleware=3/);
});

test('health guardian probes realtime at the prefixed health endpoint', () => {
  const guardian = readRepoFile('scripts/ops/health-guardian.ts');

  assert.match(guardian, /healthUrl:\s*`\$\{realtimeUrl\}\/api\/health`/);
  assert.doesNotMatch(guardian, /healthUrl:\s*`\$\{realtimeUrl\}\/health`/);
});

test('health guardian resolves escalated service-down incidents after recovery', () => {
  const guardian = readRepoFile('scripts/ops/health-guardian.ts');

  assert.match(guardian, /existingIncident\.status !== 'resolved'/);
  assert.doesNotMatch(guardian, /existingIncident\.status === 'open'/);
});

test('ops reporter summarizes active incidents instead of only open incidents', () => {
  const reporter = readRepoFile('scripts/ops/ops-reporter.ts');

  assert.match(reporter, /isActiveIncident/);
  assert.doesNotMatch(reporter, /filter\(i => i\.status === 'open'\)/);
});

test('Hermes runner records post-flight balance-delta cost attribution', () => {
  const runner = readRepoFile('scripts/agents/hermes/run-hermes-skill.sh');

  assert.match(runner, /POSTFLIGHT_BALANCE="\$\(openrouter_balance_usd/);
  assert.match(runner, /COST_MICRODOLLARS=/);
  assert.match(runner, /"costMicrodollars=\$COST_MICRODOLLARS"/);
  assert.match(runner, /\$PREFLIGHT_BALANCE - \$POSTFLIGHT_BALANCE/);
});

test('ops alerting labels unresolved incident lists as active incidents', () => {
  const alerting = readRepoFile('scripts/ops/lib/alerting.ts');

  assert.match(alerting, /Active incidents/);
  assert.match(alerting, /No active incidents/);
  assert.doesNotMatch(alerting, /Open incidents/);
  assert.doesNotMatch(alerting, /No open incidents/);
});

test('validate monitor parses readiness body status instead of only HTTP 200', () => {
  const monitor = readRepoFile('scripts/validate-monitor.ts');

  assert.match(monitor, /function normalizeReadinessStatus/);
  assert.match(monitor, /const readinessBody = await readJsonBody/);
  assert.match(monitor, /services\['readiness'\] = readinessStatus/);
  assert.match(monitor, /health\.degraded/);
  assert.match(monitor, /INFRA-DEGRADED/);
  assert.doesNotMatch(monitor, /services\['readiness'\] = res\.ok \? 'healthy'/);
});

test('deploy verify requires readiness body status ok instead of only HTTP 200', () => {
  const deployVerify = readRepoFile('scripts/deploy-verify.sh');

  assert.match(deployVerify, /parse_readiness_status\(\)/);
  assert.match(deployVerify, /status=ok/);
  assert.match(deployVerify, /status=degraded/);
  assert.doesNotMatch(
    deployVerify,
    /STATUS=\$\(http_status "\$BASE_URL\/api\/v1\/health\/ready"\)\r?\nif \[\[ "\$STATUS" == "200" \]\]; then pass "GET \/api\/v1\/health\/ready -> \$STATUS"/,
  );
});

test('CI test job runs web unit tests before build-only gates', () => {
  const ciWorkflow = readRepoFile('.github/workflows/ci.yml');
  const testJob = readCiJobBlock(ciWorkflow, 'test');

  assert.match(
    testJob,
    /- name: Run web unit tests\s+working-directory: web\s+run: pnpm test --runInBand/,
  );
});

test('CI web build uses production-like public origins', () => {
  const ciWorkflow = readRepoFile('.github/workflows/ci.yml');
  const buildJob = readCiJobBlock(ciWorkflow, 'build');
  const buildWebStep = buildJob.match(
    /- name: Build web\r?\n[\s\S]*?(?=\r?\n      - name:|\r?\n  [A-Za-z0-9_-]+:\r?\n|$)/,
  );

  assert.ok(buildWebStep, 'Expected CI build job to include a Build web step');
  assert.match(buildWebStep[0], /NEXT_PUBLIC_API_URL: https:\/\/vizora\.cloud/);
  assert.match(
    buildWebStep[0],
    /NEXT_PUBLIC_SOCKET_URL: https:\/\/vizora\.cloud/,
  );
  assert.doesNotMatch(buildWebStep[0], /http:\/\/localhost/);
});
