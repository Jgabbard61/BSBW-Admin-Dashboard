'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Loader2, Save } from 'lucide-react'

interface Publisher {
  id: string
  name: string
  companyName: string | null
  website: string | null
  domain: string | null
  facebookPageUrl: string | null
  facebookPageId: string | null
  instagramUrl: string | null
  googleAdvertiserId: string | null
}

const FIELDS: { key: keyof Publisher; label: string }[] = [
  { key: 'name', label: 'Publisher name' },
  { key: 'companyName', label: 'Company name' },
  { key: 'website', label: 'Website' },
  { key: 'domain', label: 'Domain' },
  { key: 'facebookPageUrl', label: 'Facebook page URL' },
  { key: 'facebookPageId', label: 'Facebook page ID' },
  { key: 'instagramUrl', label: 'Instagram URL' },
  { key: 'googleAdvertiserId', label: 'Google advertiser ID' },
]

export function EditPublisherForm({ publisher }: { publisher: Publisher }) {
  const [values, setValues] = useState(publisher)
  const [saving, setSaving] = useState(false)
  const router = useRouter()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const { id, ...data } = values
      const res = await fetch(`/api/ad-checker/publishers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(JSON.stringify(json.error))
      toast.success('Identifiers saved')
      router.refresh()
    } catch (err: any) {
      toast.error(err.message || 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {FIELDS.map(({ key, label }) => (
          <div key={key}>
            <Label htmlFor={key}>{label}</Label>
            <Input
              id={key}
              value={values[key] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <Button type="submit" disabled={saving} size="sm">
        {saving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
        Save identifiers
      </Button>
    </form>
  )
}
