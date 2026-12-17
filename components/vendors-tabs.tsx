'use client'

import { useState } from 'react'
import { VendorsContent } from '@/components/vendors-content'
import { VendorProfilesContent } from '@/components/vendor-profiles-content'
import { cn } from '@/lib/utils'
import { BarChart3, FolderKanban } from 'lucide-react'

type Tab = 'scorecard' | 'profiles'

export function VendorsTabs() {
  const [tab, setTab] = useState<Tab>('scorecard')

  return (
    <div className="space-y-6">
      {/* Tab switcher */}
      <div className="inline-flex rounded-lg border bg-muted/40 p-1">
        <button
          onClick={() => setTab('scorecard')}
          className={cn(
            'flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors',
            tab === 'scorecard' ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <BarChart3 className="h-4 w-4" />
          Scorecard
        </button>
        <button
          onClick={() => setTab('profiles')}
          className={cn(
            'flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors',
            tab === 'profiles' ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <FolderKanban className="h-4 w-4" />
          Profiles
        </button>
      </div>

      {tab === 'scorecard' ? <VendorsContent /> : <VendorProfilesContent />}
    </div>
  )
}
