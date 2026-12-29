// Disaster recovery / new installations only. Existing databases use migrate deploy.
const { execFileSync } = require('node:child_process');
const { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PrismaClient } = require('./src/generated/prisma');

const migrations = join(__dirname, 'prisma', 'migrations');
const indexes = [
  '20260531090000_customer_hot_path_indexes',
  '20260531223800_content_folder_list_index',
];

function migrate(...args) {
  execFileSync(process.execPath, [require.resolve('prisma'), 'migrate', ...args], {
    cwd: __dirname,
    stdio: 'inherit',
  });
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a new, empty database.');
  const db = new PrismaClient();
  const stage = mkdtempSync(join(tmpdir(), 'vizora-bootstrap-'));
  try {
    const [{ empty }] = await db.$queryRaw`
      SELECT NOT EXISTS (
        SELECT 1 FROM pg_class WHERE relnamespace = current_schema()::regnamespace
      ) AS empty`;
    if (!empty) throw new Error('Refusing to bootstrap a nonempty schema. Use prisma migrate deploy for upgrades.');

    // Prisma sends a multi-statement migration as one transaction. PostgreSQL
    // requires each CREATE INDEX CONCURRENTLY to run outside a transaction.
    // Stage only the prefix, preserving every committed migration checksum.
    const names = readdirSync(migrations, { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    const start = names.indexOf(indexes[0]);
    if (start < 1 || names[start + 1] !== indexes[1]) throw new Error('Unexpected migration order');
    const schema = join(stage, 'schema.prisma');
    cpSync(join(__dirname, 'prisma', 'schema.prisma'), schema);
    for (const file of ['migration_lock.toml', ...names.slice(0, start)]) {
      cpSync(join(migrations, file), join(stage, 'migrations', file), { recursive: true });
    }
    migrate('deploy', '--schema', schema);

    for (const name of indexes) {
      const sql = readFileSync(join(migrations, name, 'migration.sql'), 'utf8');
      const statements = sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      if (!statements.length || statements.some(s => !s.startsWith('CREATE INDEX CONCURRENTLY IF NOT EXISTS '))) {
        throw new Error(`Expected only concurrent indexes in ${name}`);
      }
      // Static repository SQL only. Never mark a file applied on partial success.
      for (const statement of statements) await db.$executeRawUnsafe(statement);
      migrate('resolve', '--applied', name);
    }
    migrate('deploy');
    migrate('status');
  } finally {
    await db.$disconnect();
    rmSync(stage, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
