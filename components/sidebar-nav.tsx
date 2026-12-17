'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard,
  Users,
  ShoppingCart,
  FileText,
  PhoneCall,
  LogOut,
  Receipt,
  ClipboardCheck,
  Megaphone,
  Bot,
  Radio,
  Bell,
  ListChecks,
  History,
  FileEdit,
  KeyRound,
  Siren,
  PhoneOff,
  MailWarning,
  FolderKanban,
  ChevronDown,
  Eye,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'

const navItems = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/ops-agent', label: 'Ops Assistant', icon: Bot },
  { href: '/campaigns', label: 'Campaigns', icon: Radio },
  { href: '/active-campaigns', label: 'Active Campaigns', icon: Eye },
  { href: '/buyers', label: 'Buyers', icon: ShoppingCart },
  { href: '/call-qa', label: 'Call QA Logs', icon: PhoneCall },
  { href: '/sales-monitoring', label: 'Sales Monitoring', icon: ClipboardCheck },
  { href: '/notifications', label: 'Notifications', icon: Bell },
  { href: '/ad-checker', label: 'Ad Checker', icon: Megaphone },
  { href: '/document-templates', label: 'Document Templates', icon: FileEdit },
]

// Everything to do with managing vendors and their portal access/paperwork —
// pulled into its own dropdown (same collapsible pattern as Miscellaneous
// below) so the main sidebar isn't dominated by vendor-related entries.
const vendorsPortalItems = [
  { href: '/vendors', label: 'Vendors', icon: Users },
  { href: '/vendor-portal-access', label: 'Vendor Portal Access', icon: KeyRound },
  { href: '/insertion-orders', label: 'Insertion Orders', icon: FileText },
]

// Billing + the two billing-adjacent reporting pages — same reasoning as
// Vendors Portal above, just for the money-side pages.
const billingItems = [
  { href: '/billing', label: 'Billing', icon: Receipt },
  { href: '/billing-terms', label: 'Billing Terms', icon: ListChecks },
  { href: '/billing-history', label: 'Billing History', icon: History },
]

// Per Jake's request to declutter the sidebar — these aren't removed, just
// tucked into a collapsed "Miscellaneous" group so the main nav reads cleaner.
const miscItems = [
  { href: '/loss-monitor', label: 'Loss Monitor', icon: Siren },
  { href: '/non-conversion-qa', label: 'Non-Conversion QA', icon: PhoneOff },
  { href: '/email-failures', label: 'Failed Emails', icon: MailWarning },
  { href: '/service-direct', label: 'ServiceDirect Reconciliation', icon: ShieldCheck },
]

function NavGroup({
  label,
  icon: GroupIcon,
  items,
  pathname,
}: {
  label: string
  icon: any
  items: { href: string; label: string; icon: any }[]
  pathname: string | null
}) {
  const isActive = items.some((item) => pathname?.startsWith?.(item.href))
  const [open, setOpen] = useState(false)
  const expanded = open || isActive

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
          isActive
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
        )}
      >
        <GroupIcon className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">{label}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', expanded && 'rotate-180')} />
      </button>
      {expanded && (
        <div className="ml-4 mt-1 space-y-1 border-l pl-3">
          {items.map((item) => {
            const itemActive = pathname?.startsWith?.(item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  itemActive
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function SidebarNav() {
  const pathname = usePathname()
  const isMiscActive = miscItems.some((item) => pathname?.startsWith?.(item.href))
  const [miscOpen, setMiscOpen] = useState(false)
  const miscExpanded = miscOpen || isMiscActive

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 px-2 py-3 mb-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/bsbw-icon.png" alt="BSBW" className="h-9 w-9 rounded-lg object-contain" />
        <div>
          <h2 className="font-display text-base font-semibold tracking-tight">BSBW</h2>
          <p className="text-[11px] text-muted-foreground leading-none">Admin Dashboard</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1">
        {navItems?.map((item: any) => {
          const isActive = pathname === item?.href || (item?.href !== '/' && pathname?.startsWith?.(item?.href))
          const Icon = item?.icon
          return (
            <Link
              key={item?.href}
              href={item?.href ?? '/'}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {Icon && <Icon className="h-4 w-4 shrink-0" />}
              {item?.label}
            </Link>
          )
        })}

        <NavGroup label="Vendors Portal" icon={Users} items={vendorsPortalItems} pathname={pathname} />
        <NavGroup label="Billing" icon={Receipt} items={billingItems} pathname={pathname} />

        <div>
          <button
            type="button"
            onClick={() => setMiscOpen((o) => !o)}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              isMiscActive
                ? 'bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <FolderKanban className="h-4 w-4 shrink-0" />
            <span className="flex-1 text-left">Miscellaneous</span>
            <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', miscExpanded && 'rotate-180')} />
          </button>
          {miscExpanded && (
            <div className="ml-4 mt-1 space-y-1 border-l pl-3">
              {miscItems.map((item) => {
                const isActive = pathname?.startsWith?.(item.href)
                const Icon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </nav>

      <div className="border-t pt-3 mt-3">
        <Button
          variant="ghost"
          className="w-full justify-start gap-3 text-muted-foreground hover:text-foreground"
          onClick={() => signOut({ callbackUrl: '/login' })}
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </div>
    </div>
  )
}
