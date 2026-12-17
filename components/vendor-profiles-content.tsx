'use client'

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  Search, Users, Folder, FolderOpen, Link2, Upload, FileText, Film,
  ImageIcon, ExternalLink, Download, Trash2, Plus, Loader2, X, FileBox,
} from 'lucide-react'

interface Vendor {
  id: string
  company_name: string
  contact_name: string
  email: string
  status: string
}

interface Asset {
  id: string
  vendor_id: string
  campaign_label: string
  asset_type: 'file' | 'url'
  title: string
  note: string | null
  url: string | null
  cloud_storage_path: string | null
  file_name: string | null
  content_type: string | null
  file_size: number | null
  created_at: string
  viewUrl: string | null
}

const COMMON_CAMPAIGNS = [
  'Pest Control', 'Auto Insurance', 'Home Insurance', 'Plumbing',
  'Windows', 'Roofing', 'HVAC', 'Bath Remodel', 'Solar', 'Medicare',
]

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf', 'video/mp4']
const MAX_SIZE = 100 * 1024 * 1024 // 100MB single-part limit

function fmtSize(n: number | null): string {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function isImage(ct: string | null) { return !!ct && ct.startsWith('image/') }
function isVideo(ct: string | null) { return !!ct && ct.startsWith('video/') }
function isPdf(ct: string | null) { return ct === 'application/pdf' }

export function VendorProfilesContent() {
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [loadingVendors, setLoadingVendors] = useState(true)
  const [vendorSearch, setVendorSearch] = useState('')
  const [selected, setSelected] = useState<Vendor | null>(null)

  const [assets, setAssets] = useState<Asset[]>([])
  const [loadingAssets, setLoadingAssets] = useState(false)
  const [activeFolder, setActiveFolder] = useState<string>('__all__')

  // per-vendor asset tally for the list preview: { vendorId: { urls, files } }
  const [counts, setCounts] = useState<Record<string, { urls: number; files: number }>>({})

  // URL dialog
  const [urlDialogOpen, setUrlDialogOpen] = useState(false)
  const [urlTitle, setUrlTitle] = useState('')
  const [urlValue, setUrlValue] = useState('')
  const [urlCampaign, setUrlCampaign] = useState('')
  const [urlNote, setUrlNote] = useState('')
  const [savingUrl, setSavingUrl] = useState(false)

  // Upload dialog
  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadCampaign, setUploadCampaign] = useState('')
  const [uploadNote, setUploadNote] = useState('')
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<string>('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Preview
  const [preview, setPreview] = useState<Asset | null>(null)

  const fetchVendors = useCallback(() => {
    setLoadingVendors(true)
    fetch('/api/vendors?limit=500')
      .then((r) => r.json())
      .then((d) => setVendors(d.vendors ?? []))
      .catch(() => toast.error('Failed to load vendors'))
      .finally(() => setLoadingVendors(false))
  }, [])

  const fetchCounts = useCallback(() => {
    fetch('/api/vendors/asset-counts')
      .then((r) => r.json())
      .then((d) => setCounts(d.counts ?? {}))
      .catch(() => { /* preview counts are non-critical */ })
  }, [])

  useEffect(() => { fetchVendors(); fetchCounts() }, [fetchVendors, fetchCounts])

  const fetchAssets = useCallback((vendorId: string) => {
    setLoadingAssets(true)
    fetch(`/api/vendors/${vendorId}/assets`)
      .then((r) => r.json())
      .then((d) => setAssets(d.assets ?? []))
      .catch(() => toast.error('Failed to load assets'))
      .finally(() => setLoadingAssets(false))
  }, [])

  const selectVendor = (v: Vendor) => {
    setSelected(v)
    setActiveFolder('__all__')
    setAssets([])
    fetchAssets(v.id)
  }

  const filteredVendors = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase()
    if (!q) return vendors
    return vendors.filter((v) =>
      v.company_name?.toLowerCase().includes(q) ||
      v.contact_name?.toLowerCase().includes(q) ||
      v.email?.toLowerCase().includes(q)
    )
  }, [vendors, vendorSearch])

  // group assets by campaign_label
  const folders = useMemo(() => {
    const map = new Map<string, Asset[]>()
    for (const a of assets) {
      const key = a.campaign_label || 'General'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(a)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [assets])

  const campaignSuggestions = useMemo(() => {
    const set = new Set<string>(COMMON_CAMPAIGNS)
    for (const a of assets) if (a.campaign_label) set.add(a.campaign_label)
    return Array.from(set).sort()
  }, [assets])

  const visibleAssets = useMemo(() => {
    if (activeFolder === '__all__') return assets
    return assets.filter((a) => (a.campaign_label || 'General') === activeFolder)
  }, [assets, activeFolder])

  // ---- Add URL ----
  const openUrlDialog = () => {
    setUrlTitle(''); setUrlValue('')
    setUrlCampaign(activeFolder !== '__all__' ? activeFolder : '')
    setUrlNote('')
    setUrlDialogOpen(true)
  }

  const saveUrl = async () => {
    if (!selected) return
    if (!urlValue.trim()) { toast.error('Enter a URL'); return }
    setSavingUrl(true)
    try {
      const res = await fetch(`/api/vendors/${selected.id}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_type: 'url',
          title: urlTitle.trim(),
          url: urlValue.trim(),
          campaign_label: urlCampaign.trim() || 'General',
          note: urlNote.trim() || null,
        }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Failed')
      toast.success('Landing page added')
      setUrlDialogOpen(false)
      fetchAssets(selected.id)
      fetchCounts()
    } catch (e: any) {
      toast.error(e.message || 'Failed to add URL')
    } finally {
      setSavingUrl(false)
    }
  }

  // ---- Upload files ----
  const openUploadDialog = () => {
    setUploadCampaign(activeFolder !== '__all__' ? activeFolder : '')
    setUploadNote('')
    setPendingFiles([])
    setUploadProgress('')
    setUploadOpen(true)
  }

  const addFiles = (files: FileList | null) => {
    if (!files) return
    const arr = Array.from(files)
    const valid: File[] = []
    for (const f of arr) {
      if (!ALLOWED_TYPES.includes(f.type)) {
        toast.error(`${f.name}: unsupported type (JPG, PNG, PDF, MP4 only)`)
        continue
      }
      if (f.size > MAX_SIZE) {
        toast.error(`${f.name}: exceeds 100MB limit`)
        continue
      }
      valid.push(f)
    }
    setPendingFiles((prev) => [...prev, ...valid])
  }

  const uploadAll = async () => {
    if (!selected) return
    if (pendingFiles.length === 0) { toast.error('Add at least one file'); return }
    setUploading(true)
    let ok = 0
    try {
      for (let i = 0; i < pendingFiles.length; i++) {
        const f = pendingFiles[i]
        setUploadProgress(`Uploading ${i + 1} of ${pendingFiles.length}: ${f.name}`)
        // 1. presign
        const presignRes = await fetch(`/api/vendors/${selected.id}/assets/upload-url`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: f.name, contentType: f.type }),
        })
        if (!presignRes.ok) throw new Error((await presignRes.json()).error || 'Presign failed')
        const { uploadUrl, cloud_storage_path } = await presignRes.json()
        // 2. PUT to S3
        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': f.type },
          body: f,
        })
        if (!putRes.ok) throw new Error(`Upload failed for ${f.name}`)
        // 3. record metadata
        const metaRes = await fetch(`/api/vendors/${selected.id}/assets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            asset_type: 'file',
            title: f.name,
            cloud_storage_path,
            file_name: f.name,
            content_type: f.type,
            file_size: f.size,
            campaign_label: uploadCampaign.trim() || 'General',
            note: uploadNote.trim() || null,
          }),
        })
        if (!metaRes.ok) throw new Error(`Saving ${f.name} failed`)
        ok++
      }
      toast.success(`${ok} file${ok === 1 ? '' : 's'} uploaded`)
      setUploadOpen(false)
      fetchAssets(selected.id)
      fetchCounts()
    } catch (e: any) {
      toast.error(e.message || 'Upload failed')
      if (ok > 0) { fetchAssets(selected.id); fetchCounts() }
    } finally {
      setUploading(false)
      setUploadProgress('')
    }
  }

  // ---- Delete ----
  const confirmDelete = async () => {
    if (!selected || !deleteTarget) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/vendors/${selected.id}/assets/${deleteTarget.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      toast.success('Removed')
      setDeleteTarget(null)
      fetchAssets(selected.id)
      fetchCounts()
    } catch (e: any) {
      toast.error(e.message || 'Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  const downloadAsset = (a: Asset) => {
    if (!a.viewUrl) { toast.error('No link available'); return }
    const link = document.createElement('a')
    link.href = a.viewUrl
    link.setAttribute('download', a.file_name || a.title || 'file')
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const statusCls: Record<string, string> = {
    active: 'bg-emerald-100 text-emerald-700',
    inactive: 'bg-gray-100 text-gray-600',
    paused: 'bg-amber-100 text-amber-700',
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Vendor Profiles" description="Store each vendor's landing pages, creatives & documents — organized by campaign" />

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4">
        {/* Vendor list */}
        <Card className="h-fit">
          <CardContent className="p-3">
            <div className="relative mb-3">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search vendors..."
                className="pl-9"
                value={vendorSearch}
                onChange={(e) => setVendorSearch(e.target.value)}
              />
            </div>
            <div className="space-y-1 max-h-[calc(100vh-260px)] overflow-y-auto pr-1">
              {loadingVendors ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-11 animate-pulse bg-muted rounded-lg" />
                ))
              ) : filteredVendors.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">No vendors found.</p>
              ) : (
                filteredVendors.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => selectVendor(v)}
                    className={cn(
                      'w-full text-left rounded-lg px-3 py-2.5 transition-colors',
                      selected?.id === v.id ? 'bg-primary/10 text-primary' : 'hover:bg-muted'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm truncate">{v.company_name}</span>
                      <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full shrink-0', statusCls[v.status] || 'bg-gray-100 text-gray-600')}>{v.status}</span>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{v.contact_name}</p>
                    {(() => {
                      const c = counts[v.id]
                      const urls = c?.urls ?? 0
                      const files = c?.files ?? 0
                      if (urls === 0 && files === 0) {
                        return (
                          <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-600">
                            <FileBox className="h-3 w-3 shrink-0" />
                            Needs Creatives / Landers
                          </p>
                        )
                      }
                      const parts: string[] = []
                      if (urls > 0) parts.push(`${urls} lander${urls === 1 ? '' : 's'}`)
                      if (files > 0) parts.push(`${files} creative${files === 1 ? '' : 's'}`)
                      return (
                        <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Link2 className="h-3 w-3 shrink-0" />
                          {parts.join(' · ')}
                        </p>
                      )
                    })()}
                  </button>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        {/* Detail panel */}
        {!selected ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-24 text-center">
              <div className="h-14 w-14 rounded-2xl bg-muted flex items-center justify-center mb-4">
                <Users className="h-7 w-7 text-muted-foreground" />
              </div>
              <p className="font-medium">Select a vendor</p>
              <p className="text-sm text-muted-foreground mt-1">Choose a vendor to view and manage their marketing assets.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {/* Header + actions */}
            <Card>
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold truncate">{selected.company_name}</h3>
                  <p className="text-sm text-muted-foreground truncate">{selected.contact_name} · {selected.email}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="outline" size="sm" onClick={openUrlDialog}>
                    <Link2 className="h-4 w-4 mr-1.5" /> Add Landing Page
                  </Button>
                  <Button size="sm" onClick={openUploadDialog}>
                    <Upload className="h-4 w-4 mr-1.5" /> Upload Files
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Folder chips */}
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setActiveFolder('__all__')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  activeFolder === '__all__' ? 'bg-primary text-primary-foreground border-primary' : 'bg-white hover:bg-muted'
                )}
              >
                <FileBox className="h-4 w-4" /> All ({assets.length})
              </button>
              {folders.map(([label, items]) => (
                <button
                  key={label}
                  onClick={() => setActiveFolder(label)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                    activeFolder === label ? 'bg-primary text-primary-foreground border-primary' : 'bg-white hover:bg-muted'
                  )}
                >
                  {activeFolder === label ? <FolderOpen className="h-4 w-4" /> : <Folder className="h-4 w-4" />}
                  {label} ({items.length})
                </button>
              ))}
            </div>

            {/* Assets grid */}
            {loadingAssets ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-56 animate-pulse bg-muted rounded-xl" />
                ))}
              </div>
            ) : visibleAssets.length === 0 ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-20 text-center">
                  <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center mb-3">
                    <Folder className="h-6 w-6 text-muted-foreground" />
                  </div>
                  <p className="font-medium">No assets yet</p>
                  <p className="text-sm text-muted-foreground mt-1">Add a landing page URL or upload creatives &amp; docs for this vendor.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {visibleAssets.map((a) => (
                  <Card key={a.id} className="overflow-hidden group">
                    {/* preview area */}
                    <div
                      className="relative aspect-video bg-muted flex items-center justify-center cursor-pointer"
                      onClick={() => (a.asset_type === 'url' ? window.open(a.url || '#', '_blank') : setPreview(a))}
                    >
                      {a.asset_type === 'url' ? (
                        <div className="flex flex-col items-center text-muted-foreground">
                          <Link2 className="h-8 w-8" />
                          <span className="text-[11px] mt-1">Landing Page</span>
                        </div>
                      ) : isImage(a.content_type) && a.viewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.viewUrl} alt={a.title} className="h-full w-full object-cover" />
                      ) : isVideo(a.content_type) ? (
                        <div className="flex flex-col items-center text-muted-foreground">
                          <Film className="h-8 w-8" />
                          <span className="text-[11px] mt-1">Video (MP4)</span>
                        </div>
                      ) : isPdf(a.content_type) ? (
                        <div className="flex flex-col items-center text-red-500">
                          <FileText className="h-8 w-8" />
                          <span className="text-[11px] mt-1">PDF</span>
                        </div>
                      ) : (
                        <ImageIcon className="h-8 w-8 text-muted-foreground" />
                      )}
                      <Badge className="absolute top-2 left-2 bg-black/60 text-white hover:bg-black/60 text-[10px]">{a.campaign_label}</Badge>
                    </div>
                    {/* meta */}
                    <CardContent className="p-3">
                      <p className="font-medium text-sm truncate" title={a.title}>{a.title}</p>
                      {a.note && <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{a.note}</p>}
                      <div className="flex items-center justify-between mt-2">
                        <span className="text-[11px] text-muted-foreground">
                          {a.asset_type === 'file' ? fmtSize(a.file_size) : 'URL'}
                        </span>
                        <div className="flex items-center gap-1">
                          {a.asset_type === 'url' ? (
                            <Button variant="ghost" size="icon" className="h-7 w-7" title="Open" onClick={() => window.open(a.url || '#', '_blank')}>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon" className="h-7 w-7" title="Download" onClick={() => downloadAsset(a)}>
                              <Download className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-600" title="Delete" onClick={() => setDeleteTarget(a)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add URL dialog */}
      <Dialog open={urlDialogOpen} onOpenChange={setUrlDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Landing Page URL</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="u-title">Label</Label>
              <Input id="u-title" placeholder="e.g. Pest Control LP v2" value={urlTitle} onChange={(e) => setUrlTitle(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="u-url">URL</Label>
              <Input id="u-url" placeholder="https://..." value={urlValue} onChange={(e) => setUrlValue(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="u-campaign">Campaign / Folder</Label>
              <Input id="u-campaign" list="campaign-suggestions" placeholder="e.g. Pest Control" value={urlCampaign} onChange={(e) => setUrlCampaign(e.target.value)} />
              <datalist id="campaign-suggestions">
                {campaignSuggestions.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div>
              <Label htmlFor="u-note">Note (optional)</Label>
              <Textarea id="u-note" rows={2} placeholder="Any context..." value={urlNote} onChange={(e) => setUrlNote(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUrlDialogOpen(false)}>Cancel</Button>
            <Button onClick={saveUrl} disabled={savingUrl}>
              {savingUrl ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />} Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload dialog */}
      <Dialog open={uploadOpen} onOpenChange={(o) => !uploading && setUploadOpen(o)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Upload Creatives &amp; Documents</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="f-campaign">Campaign / Folder</Label>
              <Input id="f-campaign" list="campaign-suggestions-upload" placeholder="e.g. Auto Insurance" value={uploadCampaign} onChange={(e) => setUploadCampaign(e.target.value)} />
              <datalist id="campaign-suggestions-upload">
                {campaignSuggestions.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files) }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors',
                dragOver ? 'border-primary bg-primary/5' : 'border-muted-foreground/25 hover:border-primary/50'
              )}
            >
              <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
              <p className="text-sm font-medium">Drag &amp; drop files here, or click to browse</p>
              <p className="text-xs text-muted-foreground mt-1">JPG, PNG, PDF or MP4 · up to 100MB each</p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.pdf,.mp4,image/jpeg,image/png,application/pdf,video/mp4"
                className="hidden"
                onChange={(e) => addFiles(e.target.files)}
              />
            </div>
            {pendingFiles.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {pendingFiles.map((f, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-sm">
                    <span className="truncate">{f.name}</span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-muted-foreground">{fmtSize(f.size)}</span>
                      {!uploading && (
                        <button onClick={() => setPendingFiles((p) => p.filter((_, idx) => idx !== i))} className="text-muted-foreground hover:text-red-500">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div>
              <Label htmlFor="f-note">Note (optional, applies to all)</Label>
              <Textarea id="f-note" rows={2} placeholder="e.g. Sent by vendor 8/25" value={uploadNote} onChange={(e) => setUploadNote(e.target.value)} />
            </div>
            {uploadProgress && (
              <p className="text-xs text-primary flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {uploadProgress}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadOpen(false)} disabled={uploading}>Cancel</Button>
            <Button onClick={uploadAll} disabled={uploading || pendingFiles.length === 0}>
              {uploading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />} Upload {pendingFiles.length > 0 ? `(${pendingFiles.length})` : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview dialog */}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle className="truncate pr-8">{preview?.title}</DialogTitle></DialogHeader>
          <div className="max-h-[70vh] overflow-auto">
            {preview && isImage(preview.content_type) && preview.viewUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.viewUrl} alt={preview.title} className="w-full rounded-lg" />
            )}
            {preview && isVideo(preview.content_type) && preview.viewUrl && (
              <video src={preview.viewUrl} controls className="w-full rounded-lg" />
            )}
            {preview && isPdf(preview.content_type) && preview.viewUrl && (
              <iframe src={preview.viewUrl} className="w-full h-[70vh] rounded-lg border" title={preview.title} />
            )}
          </div>
          <DialogFooter>
            {preview && (
              <Button variant="outline" onClick={() => downloadAsset(preview)}>
                <Download className="h-4 w-4 mr-1.5" /> Download
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this asset?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleteTarget?.title}” will be permanently removed{deleteTarget?.asset_type === 'file' ? ', including the stored file' : ''}. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); confirmDelete() }} disabled={deleting} className="bg-red-600 hover:bg-red-700">
              {deleting ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Trash2 className="h-4 w-4 mr-1.5" />} Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
