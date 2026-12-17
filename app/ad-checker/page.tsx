import { DashboardShell } from '@/components/dashboard-shell'
import { AdCheckerContent } from '@/components/ad-checker/ad-checker-content'
import { getPublisherRows } from '@/lib/ad-checker/dashboardData'
import { adCheckerPrisma } from '@/lib/ad-checker/db'

export const dynamic = 'force-dynamic'

export default async function AdCheckerPage() {
  const [rows, lastRun] = await Promise.all([
    getPublisherRows(),
    adCheckerPrisma.checkRun.findFirst({ orderBy: { startedAt: 'desc' } }),
  ])

  return (
    <DashboardShell>
      <AdCheckerContent initialRows={rows} lastRunAt={lastRun?.startedAt.toISOString() ?? null} />
    </DashboardShell>
  )
}
