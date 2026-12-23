import { PrismaClient, UserRole, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed script in production. Use bootstrap:super-admin instead.');
  }

  console.log('Seeding local development database with Super Admin...');

  const devPassword = process.env.SEED_SUPER_ADMIN_PASSWORD || 'Password123!';
  const defaultPasswordHash = await bcrypt.hash(devPassword, 12);

  // Do not overwrite an existing account's password on re-seed
  await prisma.user.upsert({
    where: { username: 'superadmin' },
    update: {},
    create: {
      username: 'superadmin',
      passwordHash: defaultPasswordHash,
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
    },
  });

  console.log('✓ Super Admin account is ready (username: superadmin).');
  console.log('--------------------------------------------------');
}

main()
  .catch((e) => {
    console.error('Database seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
