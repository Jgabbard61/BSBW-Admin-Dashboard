import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
  // Default test account
  const defaultHash = await bcrypt.hash('johndoe123', 12)
  await prisma.admin_user.upsert({
    where: { email: 'john@doe.com' },
    update: {},
    create: {
      email: 'john@doe.com',
      password_hash: defaultHash,
      name: 'Admin',
      role: 'admin',
    },
  })

  // BSBW admin account
  const jakeHash = await bcrypt.hash('BrickLee5253!', 12)
  await prisma.admin_user.upsert({
    where: { email: 'Jake@bsbwinc.com' },
    update: {
      password_hash: jakeHash,
      name: 'Jake',
    },
    create: {
      email: 'Jake@bsbwinc.com',
      password_hash: jakeHash,
      name: 'Jake',
      role: 'admin',
    },
  })
  // Usman (UJ@bsbwinc.com) removed — terminated employee

  // BSBW partner account (Wahaj)
  const wahajHash = await bcrypt.hash('BSBW123!', 12)
  await prisma.admin_user.upsert({
    where: { email: 'wahaj@bsbwinc.com' },
    update: {
      password_hash: wahajHash,
      name: 'Wahaj',
    },
    create: {
      email: 'wahaj@bsbwinc.com',
      password_hash: wahajHash,
      name: 'Wahaj',
      role: 'admin',
    },
  })

  // Affiliate manager accounts
  const affHash1 = await bcrypt.hash('BSBWaffiliate1!', 12)
  await prisma.admin_user.upsert({
    where: { email: 'kaabbhinder28@gmail.com' },
    update: { password_hash: affHash1, name: 'Kaabbhinder' },
    create: {
      email: 'kaabbhinder28@gmail.com',
      password_hash: affHash1,
      name: 'Kaabbhinder',
      role: 'admin',
    },
  })

  const affHash2 = await bcrypt.hash('BSBWaffiliate2!', 12)
  await prisma.admin_user.upsert({
    where: { email: 'zd64811@gmail.com' },
    update: { password_hash: affHash2, name: 'ZD' },
    create: {
      email: 'zd64811@gmail.com',
      password_hash: affHash2,
      name: 'ZD',
      role: 'admin',
    },
  })

  const affHash3 = await bcrypt.hash('BSBWaffiliate3!', 12)
  await prisma.admin_user.upsert({
    where: { email: 'abdulmoizmughal069@gmail.com' },
    update: { password_hash: affHash3, name: 'Abdul Moiz' },
    create: {
      email: 'abdulmoizmughal069@gmail.com',
      password_hash: affHash3,
      name: 'Abdul Moiz',
      role: 'admin',
    },
  })

  console.log('Seed completed')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
