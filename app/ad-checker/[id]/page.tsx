import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { DashboardShell } from '@/components/dashboard-shell'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { StatusBadge } from '@/components/ad-checker/status-badge'
import { EditPublisherForm } from '@/components/ad-checker/edit-publisher-form'
import { adCheckerPrisma } from '@/lib/ad-checker/db'

export const dynamic = 'force-dynamic'

function fmt(d: Date | null) {
  if (!d) return '—'
  return new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default async function PublisherDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const publisher = await adCheckerPrisma.publisher.findUnique({
    where: { id },
    include: {
      activitySnapshot: true,
      adChecks: { orderBy: { checkedAt: 'desc' }, take: 52 },
      detectedAds: { orderBy: { createdAt: 'desc' }, take: 50 },
    },
  })

  if (!publisher) notFound()

  const activity = publisher.activitySnapshot

  return (
    <DashboardShell>
      <div className="space-y-6">
        <Link href="/ad-checker" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to Ad Checker
        </Link>

        <PageHeader title={publisher.name} description={publisher.companyName ?? publisher.domain ?? undefined} />

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card><CardContent className="p-4">
            <StatusBadge status={activity?.metaCurrentStatus} />
            <div className="text-xs text-muted-foreground mt-2">Meta · {activity?.metaConsecutiveWeeks ?? 0} consecutive weeks</div>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <StatusBadge status={activity?.googleCurrentStatus} />
            <div className="text-xs text-muted-foreground mt-2">Google · {activity?.googleConsecutiveWeeks ?? 0} consecutive weeks</div>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <div className="text-2xl font-semibold">{activity?.metaActiveWeeksLast12 ?? 0}/12</div>
            <div className="text-xs text-muted-foreground mt-1">Meta active weeks (12wk)</div>
          </CardContent></Card>
          <Card><CardContent className="p-4">
            <div className="text-2xl font-semibold">{activity?.googleActiveWeeksLast12 ?? 0}/12</div>
            <div className="text-xs text-muted-foreground mt-1">Google active weeks (12wk)</div>
          </CardContent></Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Identifiers</CardTitle>
            <CardDescription>
              Better identifiers (a Facebook Page ID or Google Advertiser ID) produce more reliable, false-positive-free
              matches than name/domain search alone.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EditPublisherForm publisher={publisher} />
          </CardContent>
        </Card>

        {(publisher.selfReportedCreativeUrl || publisher.selfReportedLanderUrl) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Creatives</CardTitle>
              <CardDescription>Self-reported by the vendor during onboarding (optional — not every vendor provides these).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {publisher.selfReportedCreativeUrl && (
                <div>
                  <span className="text-muted-foreground mr-2">Creative:</span>
                  <a href={publisher.selfReportedCreativeUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {publisher.selfReportedCreativeUrl}
                  </a>
                </div>
              )}
              {publisher.selfReportedLanderUrl && (
                <div>
                  <span className="text-muted-foreground mr-2">Lander:</span>
                  <a href={publisher.selfReportedLanderUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {publisher.selfReportedLanderUrl}
                  </a>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader><CardTitle className="text-lg">Check history (last 52 weeks)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Week of</TableHead>
                  <TableHead>Platform</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Ads found</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {publisher.adChecks.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>{fmt(c.weekOf)}</TableCell>
                    <TableCell>{c.platform}</TableCell>
                    <TableCell>
                      <StatusBadge status={c.status} count={c.adCount} />
                      {c.status === 'CHECK_FAILED' && c.error && (
                        <div className="text-[11px] text-muted-foreground mt-1 font-mono">{c.error}</div>
                      )}
                    </TableCell>
                    <TableCell>{c.adCount ?? '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{c.provider}</TableCell>
                    <TableCell>
                      {c.sourceUrl ? (
                        <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          Open
                        </a>
                      ) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
                {publisher.adChecks.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                      No checks run yet for this publisher.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-lg">Detected ads</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Platform</TableHead>
                  <TableHead>Advertiser</TableHead>
                  <TableHead>Landing domain</TableHead>
                  <TableHead>First seen</TableHead>
                  <TableHead>Last seen</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {publisher.detectedAds.map((ad) => (
                  <TableRow key={ad.id}>
                    <TableCell>{ad.platform}</TableCell>
                    <TableCell>{ad.advertiserName ?? '—'}</TableCell>
                    <TableCell>{ad.landingDomain ?? '—'}</TableCell>
                    <TableCell>{fmt(ad.firstSeen)}</TableCell>
                    <TableCell>{fmt(ad.lastSeen)}</TableCell>
                    <TableCell>
                      {ad.sourceUrl ? (
                        <a href={ad.sourceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                          View
                        </a>
                      ) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
                {publisher.detectedAds.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                      No ads detected yet.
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
