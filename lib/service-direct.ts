// ServiceDirect affiliate-portal API client (api.mysd.servicedirect.com).
//
// ServiceDirect's dashboard login (mysd.servicedirect.com) sits behind bot
// protection that blocks automated browser logins, and separately requires an
// OTP step — so there is no way to script a fresh login unattended. Once an
// admin has logged in by hand, though, the same Bearer JWT they get back works
// fine from a plain server-side fetch (no browser, no cookies needed) for
// roughly 7 days. The token is stored in bot_setting (admin pastes a fresh one
// from the browser's dev tools whenever the Settings page reports it expired)
// rather than re-derived here.
import { prisma } from '@/lib/db'

const SD_API_BASE = 'https://api.mysd.servicedirect.com/affiliate_insights'
const SD_TOKEN_SETTING_KEY = 'service_direct_api_token'
const SD_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface ServiceDirectEvent {
  event_timestamp: string // e.g. "2026-12-08 15:28:35.000000+00:00"
  lead_id: number
  buyer_campaign_id?: number | null
  tracking_phone_number: string | null
  lead_caller_phone_number: string | null
  lead_call_duration: number | null
  affiliate_payout_outcome: string | null // e.g. "Payable"
  marketplace_cost: number | null
  ai_summary: string | null
  aip_status_display_name: string | null
}

export class ServiceDirectAuthError extends Error {}

export async function getServiceDirectToken(): Promise<string | null> {
  const row = await prisma.bot_setting.findUnique({ where: { key: SD_TOKEN_SETTING_KEY } })
  return row?.value || null
}

export async function setServiceDirectToken(token: string): Promise<void> {
  await prisma.bot_setting.upsert({
    where: { key: SD_TOKEN_SETTING_KEY },
    create: { key: SD_TOKEN_SETTING_KEY, value: token },
    update: { value: token },
  })
}

async function sdFetch(path: string): Promise<any> {
  const token = await getServiceDirectToken()
  if (!token) {
    throw new ServiceDirectAuthError('No ServiceDirect API token is configured yet — paste one in Settings.')
  }
  const res = await fetch(`${SD_API_BASE}/${path}`, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      Authorization: `Bearer ${token}`,
      Origin: 'https://mysd.servicedirect.com',
      Referer: 'https://mysd.servicedirect.com/',
      'User-Agent': SD_USER_AGENT,
    },
    cache: 'no-store',
  })
  if (res.status === 401 || res.status === 403) {
    throw new ServiceDirectAuthError(
      `ServiceDirect rejected the stored token (HTTP ${res.status}) — it has expired and needs to be refreshed in Settings.`
    )
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`ServiceDirect API error: ${res.status} ${text.slice(0, 300)}`)
  }
  return res.json()
}

const SD_PAGE_SIZE = 100
const SD_MAX_PAGES = 200 // safety cap: 20,000 events per run, far above real volume

function sdDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

// Paginates ServiceDirect's events endpoint for the given window. date_from/
// date_to are whole-day (UTC) bounds — ServiceDirect's API only takes dates,
// not timestamps, so the window is always day-granular on their side.
export async function fetchServiceDirectEvents(from: Date, to: Date): Promise<ServiceDirectEvent[]> {
  const out: ServiceDirectEvent[] = []
  let offset = 0
  for (let page = 0; page < SD_MAX_PAGES; page++) {
    const qs = new URLSearchParams({
      date_from: sdDate(from),
      date_to: sdDate(to),
      paginate: 'true',
      offset: String(offset),
      page_size: String(SD_PAGE_SIZE),
    })
    const json = await sdFetch(`events?${qs.toString()}`)
    const rows: ServiceDirectEvent[] = json?.data ?? []
    out.push(...rows)
    if (rows.length < SD_PAGE_SIZE) break
    offset += SD_PAGE_SIZE
  }
  return out
}

// Normalizes a phone number to its last 10 digits for cross-system matching —
// ServiceDirect and Moja format numbers differently (with/without +1, dashes,
// parens), but the last 10 digits are a reliable, simple common ground.
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 10) return null
  return digits.slice(-10)
}
