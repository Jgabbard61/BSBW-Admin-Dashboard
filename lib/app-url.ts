// This app's own public URL. process.env.NEXTAUTH_URL ?? '' silently produced
// broken relative links whenever that var was unset - this throws instead, so
// a missing URL fails loudly at the call site rather than shipping a broken
// link. Mirrors the same helper in the vendor-portal repo.
export function getAppUrl(): string {
  if (process.env.NEXTAUTH_URL) return process.env.NEXTAUTH_URL
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  throw new Error('getAppUrl(): neither NEXTAUTH_URL nor VERCEL_PROJECT_PRODUCTION_URL is set - cannot build an absolute app URL')
}
