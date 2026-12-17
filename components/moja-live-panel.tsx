'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Radio,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  PauseCircle,
  PlayCircle,
  PhoneCall,
  Users,
  Activity,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface MojaRTB {
  id: string
  name: string
  type: string
  buyerId: string | null
  buyerName: string
  status: 'active' | 'paused' | 'inactive'
  pausedUntil: string | null
  pausedBy: string | null
  maxConcurrency: number | null
}

interface MojaBuyerRow {
  id: string
  name: string
  isActive: boolean
}

interface LiveOverview {
  ok?: boolean
  rtbs: MojaRTB[]
  buyers: MojaBuyerRow[]
  summary: {
    activeRtbs: number
    pausedRtbs: number
    totalRtbs: number
    activeBuyers: number
    totalBuyers: number
    liveCalls: number
  }
  updatedAt: string
}

const REFRESH_MS = 45000

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'America/New_York',
    })
  } catch {
    return ''
  }
}

function formatPausedUntil(iso: string | null): string | null {
  if (!iso) return null
  try {
    const d = new Date(iso)
    // Treat far-future dates (e.g. year 2099) as an indefinite pause.
    if (d.getUTCFullYear() >= 2090) return 'indefinitely'
    return (
      'until ' +
      d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'America/New_York',
      })
    )
  } catch {
    return null
  }
}

export function MojaLivePanel() {
  const [data, setData] = useState<LiveOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [mounted, setMounted] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async (isRefresh: boolean) => {
    if (isRefresh) setRefreshing(true)
    try {
      const res = await fetch('/api/moja/live', { cache: 'no-store' })
      if (!res.ok) throw new Error('request failed')
      const json: LiveOverview = await res.json()
      setData(json)
      setError(json.ok === false)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    setMounted(true)
    load(false)
    timerRef.current = setInterval(() => load(true), REFRESH_MS)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [load])

  const toggle = (buyer: string) =>
    setExpanded((prev) => ({ ...prev, [buyer]: !prev[buyer] }))

  // Group RTBs by buyer name
  const groups: { buyer: string; rtbs: MojaRTB[] }[] = []
  if (data?.rtbs?.length) {
    const map = new Map<string, MojaRTB[]>()
    for (const r of data.rtbs) {
      const key = r.buyerName || 'Unassigned'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(r)
    }
    for (const [buyer, rtbs] of map.entries()) {
      rtbs.sort((a, b) => a.name.localeCompare(b.name))
      groups.push({ buyer, rtbs })
    }
    groups.sort((a, b) => a.buyer.localeCompare(b.buyer))
  }

  const summary = data?.summary

  return (
    <Card className="border-l-4 border-l-violet-500">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-violet-500" />
            <CardTitle className="text-lg">Moja AI — Live RTB Status</CardTitle>
            <Badge variant="secondary" className="bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300">
              Live
            </Badge>
          </div>
          <div className="flex items-center gap-3">
            {mounted && data?.updatedAt && !error && (
              <span className="text-xs text-muted-foreground">
                Updated {formatClock(data.updatedAt)} ET
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => load(true)}
              disabled={refreshing || loading}
            >
              <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="py-8 text-center text-sm text-muted-foreground">Loading live status…</div>
        ) : error ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            Live status from Moja AI is temporarily unavailable. The rest of the dashboard is unaffected.
          </div>
        ) : (
          <>
            {/* Summary strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                  <PlayCircle className="h-3.5 w-3.5 text-emerald-500" /> Active RTBs
                </div>
                <div className="text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
                  {summary?.activeRtbs ?? 0}
                  <span className="text-sm font-normal text-muted-foreground">/{summary?.totalRtbs ?? 0}</span>
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                  <PauseCircle className="h-3.5 w-3.5 text-amber-500" /> Paused RTBs
                </div>
                <div className="text-2xl font-semibold text-amber-600 dark:text-amber-400">
                  {summary?.pausedRtbs ?? 0}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                  <Users className="h-3.5 w-3.5 text-blue-500" /> Active Buyers
                </div>
                <div className="text-2xl font-semibold">
                  {summary?.activeBuyers ?? 0}
                  <span className="text-sm font-normal text-muted-foreground">/{summary?.totalBuyers ?? 0}</span>
                </div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
                  <PhoneCall className="h-3.5 w-3.5 text-violet-500" /> Live Calls
                </div>
                <div className="text-2xl font-semibold text-violet-600 dark:text-violet-400">
                  {summary?.liveCalls ?? 0}
                </div>
              </div>
            </div>

            {/* RTBs grouped by buyer */}
            {groups.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                No RTBs configured in Moja AI yet.
              </div>
            ) : (
              <div className="space-y-2">
                {groups.map(({ buyer, rtbs }) => {
                  const isOpen = expanded[buyer] ?? true
                  const activeCount = rtbs.filter((r) => r.status === 'active').length
                  const pausedCount = rtbs.filter((r) => r.status === 'paused').length
                  return (
                    <div key={buyer} className="rounded-lg border overflow-hidden">
                      <button
                        onClick={() => toggle(buyer)}
                        className="w-full flex items-center justify-between px-4 py-3 bg-muted/40 hover:bg-muted/60 transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          )}
                          <span className="font-medium">{buyer}</span>
                          <span className="text-xs text-muted-foreground">({rtbs.length})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {activeCount > 0 && (
                            <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                              {activeCount} active
                            </Badge>
                          )}
                          {pausedCount > 0 && (
                            <Badge variant="secondary" className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                              {pausedCount} paused
                            </Badge>
                          )}
                        </div>
                      </button>
                      {isOpen && (
                        <div className="divide-y">
                          {rtbs.map((r) => {
                            const pausedInfo = formatPausedUntil(r.pausedUntil)
                            return (
                              <div key={r.id} className="flex items-center justify-between px-4 py-2.5 gap-3">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm font-medium truncate">{r.name}</span>
                                    {r.type && (
                                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                        {r.type}
                                      </span>
                                    )}
                                  </div>
                                  {r.status === 'paused' && (
                                    <div className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                                      Paused {pausedInfo ?? ''}
                                      {r.pausedBy ? ` by ${r.pausedBy}` : ''}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {/* Moja returns max_concurrency: 0 for an RTB with no concurrency
                                      cap configured (confirmed: these RTBs route and convert calls
                                      fine) — showing "cap 0" there reads as "blocked", so only show
                                      the badge once a real cap is set. */}
                                  {r.maxConcurrency != null && r.maxConcurrency > 0 && (
                                    <span className="text-xs text-muted-foreground hidden sm:inline">
                                      cap {r.maxConcurrency}
                                    </span>
                                  )}
                                  {r.status === 'active' ? (
                                    <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                                      <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                      Active
                                    </Badge>
                                  ) : r.status === 'paused' ? (
                                    <Badge variant="secondary" className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                                      Paused
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="text-muted-foreground">
                                      Inactive
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
