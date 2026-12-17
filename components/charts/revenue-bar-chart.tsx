'use client'

import { useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export interface RevenueBarRow {
  id: string
  name: string
  revenue: number
  payout: number
  conversions?: number
}

const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Shared ranked bar + hover-detail pattern used across Dashboard/Billing/Loss
// Monitor/etc: bar length = revenue (magnitude), bar color = margin sign
// (polarity), hovering a bar fills the detail card below it — same convention
// established on the Vendors scorecard page, reused here since the underlying
// data shape (name/revenue/payout/conversions) repeats across several pages.
export function RevenueBarChart({ rows, title, limit = 10 }: { rows: RevenueBarRow[]; title: string; limit?: number }) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const top = [...rows].sort((a, b) => b.revenue - a.revenue).slice(0, limit)
  if (top.length === 0) return null
  const max = Math.max(1, ...top.map((r) => r.revenue))
  const hovered = top.find((r) => r.id === hoveredId) ?? top[0]
  const hoveredMargin = hovered.revenue - hovered.payout

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-5 pb-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display font-semibold text-sm">{title}</h3>
            <p className="text-xs text-muted-foreground">Top {top.length} · hover a bar for the full breakdown</p>
          </div>
          <div className="space-y-2.5">
            {top.map((r) => {
              const pct = Math.max(2, (r.revenue / max) * 100)
              const margin = r.revenue - r.payout
              const isHovered = hoveredId === r.id
              return (
                <div
                  key={r.id}
                  className="flex items-center gap-3 cursor-default"
                  onMouseEnter={() => setHoveredId(r.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  <span className="w-[150px] shrink-0 truncate text-xs font-medium" title={r.name}>{r.name}</span>
                  <div className="flex-1 h-5 rounded bg-muted/60 relative overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded transition-[width] duration-200',
                        margin >= 0 ? 'bg-emerald-500' : 'bg-red-500',
                        isHovered && 'ring-2 ring-primary ring-offset-1',
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-[88px] shrink-0 text-right text-xs font-mono">{money(r.revenue)}</span>
                </div>
              )
            })}
          </div>
          <div className="flex items-center gap-4 mt-4 pt-3 border-t text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Profitable</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-red-500" /> Unprofitable</span>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-5 pb-5">
          <h3 className="font-display font-semibold text-sm truncate mb-3" title={hovered.name}>{hovered.name}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Revenue</p>
              <p className="font-mono font-medium text-emerald-600">{money(hovered.revenue)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Payout</p>
              <p className="font-mono font-medium">{money(hovered.payout)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Margin</p>
              <p className={cn('font-mono font-medium', hoveredMargin < 0 ? 'text-red-600' : 'text-emerald-600')}>{money(hoveredMargin)}</p>
            </div>
            {hovered.conversions != null && (
              <div>
                <p className="text-xs text-muted-foreground">Conversions</p>
                <p className="font-mono font-medium">{hovered.conversions}</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
