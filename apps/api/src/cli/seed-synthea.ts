import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { DatabaseConnection } from '../core/db/database.module';
import { seedDirectory } from '../modules/fhir-import/seed';

async function seed() {
  const args = parseArgs({ options: { org: { type: 'string' } }, allowPositionals: true });
  const input = z
    .object({
      slug: z.string().regex(/^[a-z0-9-]{1,63}$/),
      directory: z.string().min(1),
      databaseUrl: z.url({ protocol: /^postgres(ql)?$/ }),
    })
    .safeParse({
      slug: args.values.org,
      directory: args.positionals[0],
      databaseUrl: process.env.DATABASE_URL,
    });
  if (!input.success || args.positionals.length !== 1) {
    process.stderr.write(
      'USAGE: Set DATABASE_URL for the disposable clinic_app database and run pnpm seed:synthea --org <slug> <dir>\n',
    );
    return 2;
  }
  const { slug, directory, databaseUrl } = input.data;
  const connection = new DatabaseConnection(databaseUrl, 'clinic_app', 'clinik-seed-synthea');
  try {
    await connection.onModuleInit();
    const summary = await seedDirectory(connection, slug, directory);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    return summary.failedBundles.length || !summary.bundles ? 1 : 0;
  } finally {
    await connection.onModuleDestroy();
  }
}

void seed().then(
  (status) => {
    process.exitCode = status;
  },
  () => {
    process.stderr.write('SYNTHETIC_SEED_FAILED\n');
    process.exitCode = 1;
  },
);
