import { cn } from '@/lib/utils'

type Status = 'ACTIVE' | 'NOT_DETECTED' | 'CHECK_FAILED' | null | undefined

const LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  NOT_DETECTED: 'Not detected',
  CHECK_FAILED: 'Check failed',
  NONE: 'No data yet',
}

const CLASSES: Record<string, string> = {
  ACTIVE: 'bg-emerald-100 text-emerald-700',
  NOT_DETECTED: 'bg-gray-100 text-gray-600',
  CHECK_FAILED: 'bg-red-100 text-red-700',
  NONE: 'bg-gray-100 text-gray-400',
}

export function StatusBadge({ status, count }: { status: Status; count?: number | null }) {
  const key = status ?? 'NONE'
  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', CLASSES[key])}>
      {LABELS[key]}
      {key === 'ACTIVE' && typeof count === 'number' ? ` — ${count} ad${count === 1 ? '' : 's'}` : ''}
    </span>
  )
}
