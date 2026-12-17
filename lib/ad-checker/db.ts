import { PrismaClient } from '@/lib/generated/ad-checker-client'

const globalForAdCheckerPrisma = globalThis as unknown as { adCheckerPrisma?: PrismaClient }

export const adCheckerPrisma =
  globalForAdCheckerPrisma.adCheckerPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForAdCheckerPrisma.adCheckerPrisma = adCheckerPrisma
