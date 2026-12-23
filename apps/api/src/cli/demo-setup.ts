import 'reflect-metadata';
import { resolve } from 'node:path';
import { DatabaseConnection } from '../core/db/database.module';
import { demoSetup, DemoInputError, demoUsers } from './demo-data';

async function main() {
  const connection = new DatabaseConnection(
    process.env.DATABASE_URL ?? '',
    'clinic_app',
    'clinik-demo',
  );
  try {
    if (process.env.NODE_ENV === 'production')
      throw new DemoInputError('Demo setup refuses production.');
    if (!process.env.DEMO_PASSWORD)
      throw new DemoInputError('DEMO_PASSWORD is required (12–128 characters).');
    if (!process.env.DATABASE_URL)
      throw new DemoInputError('Set DATABASE_URL for the disposable clinic_app database.');
    await connection.onModuleInit();
    const count = await demoSetup(
      connection,
      resolve('database/seed/synthea'),
      process.env.DEMO_PASSWORD,
      new Date(),
    );
    console.log('Demo clinics ready. Appointments added', count);
    console.log(
      'Append @example.test to each login. Use DEMO_PASSWORD for newly created accounts.',
    );
    console.table(demoUsers.map(([login, role]) => ({ login, role })));
  } finally {
    await connection.onModuleDestroy();
  }
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof DemoInputError
      ? error.message
      : 'Demo setup failed. Check the database role, migrations and Synthea directory.',
  );
  process.exitCode = 1;
});
