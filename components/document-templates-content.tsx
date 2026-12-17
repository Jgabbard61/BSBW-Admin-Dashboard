'use client'

import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/hooks/use-toast'
import { FileText, Loader2, Save, AlertTriangle, Download } from 'lucide-react'

interface TemplateState {
  content: string
  isDefault: boolean
  updatedAt: string | null
  updatedBy: string | null
}

type TemplateKey = 'io_terms' | 'lpa_terms'

const TAB_META: Record<TemplateKey, { label: string; description: string }> = {
  io_terms: {
    label: 'Insertion Order',
    description:
      'Sections 2–12 of every IO (Payment Terms through Miscellaneous). Section 1 (Campaign Specifications — payout, industry, etc.) is always generated fresh per deal and is not part of this template.',
  },
  lpa_terms: {
    label: 'Lead Purchase Agreement',
    description:
      'The full LPA body (WHEREAS clauses through Execution). The opening paragraph with the vendor’s name and entity/jurisdiction clause is generated fresh per vendor and is not part of this template.',
  },
}

function fmtDateTime(iso: string | null) {
  if (!iso) return null
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  } catch {
    return iso
  }
}

export function DocumentTemplatesContent() {
  const { toast } = useToast()
  const [templates, setTemplates] = useState<Record<TemplateKey, TemplateState> | null>(null)
  const [drafts, setDrafts] = useState<Record<TemplateKey, string>>({ io_terms: '', lpa_terms: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<TemplateKey | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/document-templates')
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Failed to load')
      const next: Record<TemplateKey, TemplateState> = { io_terms: null as any, lpa_terms: null as any }
      for (const t of data.templates) next[t.key as TemplateKey] = t
      setTemplates(next)
      setDrafts({ io_terms: next.io_terms.content, lpa_terms: next.lpa_terms.content })
    } catch (error: any) {
      toast({ title: 'Could not load document templates', description: error?.message, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [load])

  const isDirty = (key: TemplateKey) => templates != null && drafts[key] !== templates[key].content

  const save = async (key: TemplateKey) => {
    setSaving(key)
    try {
      const res = await fetch('/api/document-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, content: drafts[key] }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Save failed')
      setTemplates((prev) => (prev ? { ...prev, [key]: data } : prev))
      toast({ title: `${TAB_META[key].label} template saved`, description: 'Applies to new documents and any still-unsigned ones immediately.' })
    } catch (error: any) {
      toast({ title: 'Save failed', description: error?.message, variant: 'destructive' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Document Templates"
        description="Edit the master legal boilerplate for Insertion Orders and Lead Purchase Agreements, system-wide."
      />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="text-sm text-muted-foreground">
            Need a blank copy to send someone (e.g. &quot;here&apos;s our IO/LPA format&quot;)? Download a
            sample — stand-in company name, a couple of real campaigns, current template text.
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href="/api/document-templates/sample?key=io_terms">
                <Download className="h-3.5 w-3.5 mr-1.5" /> Sample IO (Word)
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href="/api/document-templates/sample?key=lpa_terms">
                <Download className="h-3.5 w-3.5 mr-1.5" /> Sample LPA (Word)
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Scope of a save</AlertTitle>
        <AlertDescription>
          A saved change applies to every new IO/LPA from now on, and re-renders live on any IO/LPA a vendor hasn&rsquo;t signed yet
          (so they&rsquo;ll see the updated text the next time they open their sign link). It never changes a document a vendor has
          already signed — that stays exactly as they signed it, permanently.
        </AlertDescription>
      </Alert>

      {loading || !templates ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
        </div>
      ) : (
        <Tabs defaultValue="io_terms">
          <TabsList>
            <TabsTrigger value="io_terms">
              <FileText className="h-3.5 w-3.5 mr-1.5" /> Insertion Order
            </TabsTrigger>
            <TabsTrigger value="lpa_terms">
              <FileText className="h-3.5 w-3.5 mr-1.5" /> Lead Purchase Agreement
            </TabsTrigger>
          </TabsList>

          {(['io_terms', 'lpa_terms'] as TemplateKey[]).map((key) => (
            <TabsContent key={key} value={key} className="space-y-3">
              <Card>
                <CardContent className="pt-6 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <p className="text-sm text-muted-foreground">{TAB_META[key].description}</p>
                    <div className="text-right text-xs text-muted-foreground whitespace-nowrap">
                      {templates[key].isDefault ? (
                        <Badge variant="outline">Showing default — never saved</Badge>
                      ) : (
                        <>
                          Last saved {fmtDateTime(templates[key].updatedAt)}
                          {templates[key].updatedBy ? ` by ${templates[key].updatedBy}` : ''}
                        </>
                      )}
                    </div>
                  </div>

                  <Textarea
                    value={drafts[key]}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="font-mono text-xs min-h-[60vh]"
                    spellCheck={false}
                  />

                  <div className="flex items-center justify-end gap-2">
                    {isDirty(key) && <span className="text-xs text-amber-600">Unsaved changes</span>}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isDirty(key) || saving === key}
                      onClick={() => setDrafts((prev) => ({ ...prev, [key]: templates[key].content }))}
                    >
                      Revert
                    </Button>
                    <Button size="sm" disabled={!isDirty(key) || saving === key} onClick={() => save(key)}>
                      {saving === key ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                      Save
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  )
}
