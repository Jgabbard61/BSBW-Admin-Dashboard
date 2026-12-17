'use client'

import { useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'

export interface TrendPoint {
  label: string
  value: number
}

const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 })

// Single-series change-over-time line — one axis, one hue, no legend needed
// (the title names the series). Hover shows a crosshair + tooltip, per the
// dataviz skill's default interaction layer for line charts.
export function TrendLineChart({ title, points }: { title: string; points: TrendPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const W = 600
  const H = 140
  const PAD = 24

  const { path, areaPath, coords, max, min } = useMemo(() => {
    if (points.length === 0) return { path: '', areaPath: '', coords: [] as { x: number; y: number }[], max: 0, min: 0 }
    const vals = points.map((p) => p.value)
    const max = Math.max(...vals, 0)
    const min = Math.min(...vals, 0)
    const range = max - min || 1
    const stepX = points.length > 1 ? (W - PAD * 2) / (points.length - 1) : 0
    const coords = points.map((p, i) => ({
      x: PAD + i * stepX,
      y: PAD + (1 - (p.value - min) / range) * (H - PAD * 2),
    }))
    const path = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ')
    const areaPath = `${path} L ${coords[coords.length - 1].x} ${H - PAD} L ${coords[0].x} ${H - PAD} Z`
    return { path, areaPath, coords, max, min }
  }, [points])

  if (points.length === 0) return null

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = ((e.clientX - rect.left) / rect.width) * W
    let nearest = 0
    let bestDist = Infinity
    coords.forEach((c, i) => {
      const d = Math.abs(c.x - relX)
      if (d < bestDist) { bestDist = d; nearest = i }
    })
    setHoverIdx(nearest)
  }

  const hovered = hoverIdx != null ? points[hoverIdx] : null
  const hoveredCoord = hoverIdx != null ? coords[hoverIdx] : null

  return (
    <Card>
      <CardContent className="pt-5 pb-5">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-display font-semibold text-sm">{title}</h3>
          {hovered && (
            <p className="text-xs text-muted-foreground">{hovered.label}: <span className="font-mono font-medium text-foreground">{money(hovered.value)}</span></p>
          )}
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[140px]"
          onMouseMove={handleMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="currentColor" strokeOpacity={0.12} />
          <path d={areaPath} fill="currentColor" className="text-primary" fillOpacity={0.08} stroke="none" />
          <path d={path} fill="none" className="text-primary" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          {hoveredCoord && (
            <>
              <line x1={hoveredCoord.x} y1={PAD} x2={hoveredCoord.x} y2={H - PAD} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="3 3" />
              <circle cx={hoveredCoord.x} cy={hoveredCoord.y} r={4} className="text-primary" fill="currentColor" stroke="white" strokeWidth={1.5} />
            </>
          )}
        </svg>
        <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
          <span>{points[0]?.label}</span>
          <span>{points[points.length - 1]?.label}</span>
        </div>
      </CardContent>
    </Card>
  )
}
