import 'dotenv/config';
import { createRequire } from 'node:module';
import { Logger } from '@nestjs/common';
import { runFullSeed } from './full-seed.mjs';

const require = createRequire(import.meta.url);
const { PrismaService } = require('../dist/core/prisma/prisma.service.js');
const { BootstrapService } = require('../dist/core/bootstrap/bootstrap.service.js');

/**
 * Standalone Prisma/CLI seeder entrypoint (`pnpm db:seed` / `prisma db seed`).
 * Runs BootstrapService first, then seeds all Community modules via the API.
 */
async function main() {
  const logger = new Logger('DatabaseSeeder');
  const prisma = new PrismaService();

  await prisma.$connect();
  try {
    const bootstrapService = new BootstrapService(prisma);
    await bootstrapService.bootstrapDevelopmentTenant();
    await runFullSeed(prisma);
    logger.log('Database seeding completed.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Database seeding failed:', err);
  process.exit(1);
});
