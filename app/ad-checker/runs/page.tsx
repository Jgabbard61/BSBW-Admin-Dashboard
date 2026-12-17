import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard-shell'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { adCheckerPrisma } from '@/lib/ad-checker/db'

export const dynamic = 'force-dynamic'

function fmt(d: Date | null) {
  if (!d) return '—'
  return new Date(d).toLocaleString()
}

export default async function AdCheckerRunsPage() {
  const runs = await adCheckerPrisma.checkRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 })

  return (
    <DashboardShell>
      <div className="space-y-6">
        <Link href="/ad-checker" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to Ad Checker
        </Link>

        <PageHeader title="Weekly Run History" description="Every automated or manual run, with pass/fail counts per platform." />

        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Started</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Publishers</TableHead>
                  <TableHead>Meta (A/N/F)</TableHead>
                  <TableHead>Google (A/N/F)</TableHead>
                  <TableHead>Active both</TableHead>
                  <TableHead>Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((r) => {
                  const durationMs = r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null
                  return (
                    <TableRow key={r.id}>
                      <TableCell>{fmt(r.startedAt)}</TableCell>
                      <TableCell className="text-muted-foreground">{r.triggeredBy}</TableCell>
                      <TableCell>{r.publishersChecked}</TableCell>
                      <TableCell>{r.metaActive} / {r.metaNotDetected} / {r.metaFailed}</TableCell>
                      <TableCell>{r.googleActive} / {r.googleNotDetected} / {r.googleFailed}</TableCell>
                      <TableCell>{r.activeBoth}</TableCell>
                      <TableCell>{durationMs ? `${(durationMs / 1000).toFixed(1)}s` : 'running…'}</TableCell>
                    </TableRow>
                  )
                })}
                {runs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                      No runs yet. Trigger one from the Ad Checker page.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </DashboardShell>
  )
}
