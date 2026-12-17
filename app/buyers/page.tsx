import { DashboardShell } from '@/components/dashboard-shell'
import { BuyersContent } from '@/components/buyers-content'

export const dynamic = 'force-dynamic'

export default function BuyersPage() {
  return (
    <DashboardShell>
      <BuyersContent />
    </DashboardShell>
  )
}
