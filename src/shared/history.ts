// ---------------------------------------------------------------------------
// Daily price summary.
//
// Once per UTC day the scan workflow appends one compact line per region to
// history/<YYYY-MM>.ndjson and commits it. The file is newline-delimited JSON
// so each day only adds lines (small, readable diffs) and consumers can parse
// it line by line. The summary is real project data (price history per item
// and difficulty); the daily commit also keeps the repository active, which
// stops GitHub from disabling the scheduled scan after 60 days without commits.
// ---------------------------------------------------------------------------

import type { CompactBonusTable } from './bonuses.ts'
import { copperToGold, decodeItem } from './decode.ts'
import { CURRENT_SEASON, seasonItemMap, type DifficultyKey, type SeasonConfig } from './season.ts'
import type { RegionData } from './types.ts'

export interface PriceStats {
  /** Number of listings. */
  n: number
  /** Cheapest buyout, in gold. */
  min: number
  /** Median buyout, in gold. */
  med: number
  /** Cheapest buyout among listings that have a socket, in gold. Absent when there is none. */
  sock?: number
}

export interface DaySummary {
  /** UTC day of the scan, YYYY-MM-DD. */
  date: string
  region: string
  season: string
  /** When the scan finished (ISO). */
  generatedAt: string
  /** Newest Blizzard auction snapshot the scan used (ISO). */
  snapshot?: string
  /** WoW Token price in gold. */
  token?: number
  /** Season BoE listings in the region. */
  listings: number
  /** Item id -> difficulty -> price statistics. Combinations without listings are omitted. */
  items: Record<string, Partial<Record<DifficultyKey, PriceStats>>>
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid] as number
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2
}

/** Reduce one region's scan to per-item, per-difficulty price statistics. */
export function summarizeRegion(data: RegionData, table: CompactBonusTable, season: SeasonConfig = CURRENT_SEASON): DaySummary {
  const seasonItems = seasonItemMap(season)
  const buckets = new Map<string, { all: number[]; socket: number[] }>()
  let listings = 0

  for (const a of data.auctions) {
    const item = seasonItems.get(a.item)
    if (!item) continue
    listings++
    const decoded = decodeItem({ itemId: a.item, bonusIds: a.b, modifiers: a.m, baseIlvl: item.baseIlvl }, table, season)
    if (!decoded.difficulty) continue
    const key = `${a.item}:${decoded.difficulty}`
    let bucket = buckets.get(key)
    if (!bucket) buckets.set(key, (bucket = { all: [], socket: [] }))
    bucket.all.push(a.buyout)
    if (decoded.socket) bucket.socket.push(a.buyout)
  }

  // Emit in season order so lines stay comparable from day to day.
  const items: DaySummary['items'] = {}
  for (const itemId of seasonItems.keys()) {
    const perDifficulty: Partial<Record<DifficultyKey, PriceStats>> = {}
    for (const difficulty of season.difficulties) {
      const bucket = buckets.get(`${itemId}:${difficulty.key}`)
      if (!bucket || bucket.all.length === 0) continue
      const sorted = [...bucket.all].sort((x, y) => x - y)
      const stats: PriceStats = { n: sorted.length, min: copperToGold(sorted[0] as number), med: copperToGold(median(sorted)) }
      if (bucket.socket.length > 0) stats.sock = copperToGold(Math.min(...bucket.socket))
      perDifficulty[difficulty.key] = stats
    }
    if (Object.keys(perDifficulty).length > 0) items[String(itemId)] = perDifficulty
  }

  let newestSnapshot = 0
  for (const realm of Object.values(data.realms)) {
    const t = realm.lastModified ? Date.parse(realm.lastModified) : NaN
    if (Number.isFinite(t) && t > newestSnapshot) newestSnapshot = t
  }

  const summary: DaySummary = { date: data.generatedAt.slice(0, 10), region: data.region, season: data.season, generatedAt: data.generatedAt, listings, items }
  if (newestSnapshot > 0) summary.snapshot = new Date(newestSnapshot).toISOString()
  if (typeof data.tokenPrice === 'number' && data.tokenPrice > 0) summary.token = copperToGold(data.tokenPrice)
  // Keep a stable key order: date, region, season, generatedAt, snapshot, token, listings, items.
  const { items: summaryItems, listings: summaryListings, ...head } = summary
  return { ...head, listings: summaryListings, items: summaryItems }
}

/** A scan is worth recording when it is recent, has listings, and almost every realm was read. */
export function isRecordable(data: RegionData, now: Date = new Date()): { ok: true } | { ok: false; reason: string } {
  const scannedAt = Date.parse(data.generatedAt)
  if (!Number.isFinite(scannedAt)) return { ok: false, reason: 'the scan has no timestamp' }
  if (now.getTime() - scannedAt > 3 * 3_600_000) return { ok: false, reason: `the scan data is from ${data.generatedAt}, not from this run` }
  if (data.auctions.length === 0) return { ok: false, reason: 'the scan found no listings' }
  const s = data.stats
  if (s && s.realmsTotal > 0 && s.realmsFailed / s.realmsTotal > 0.1) return { ok: false, reason: `${s.realmsFailed} of ${s.realmsTotal} realms could not be read` }
  return { ok: true }
}

/** history/<YYYY-MM>.ndjson for a YYYY-MM-DD date. */
export function historyFileName(date: string): string {
  return `${date.slice(0, 7)}.ndjson`
}

/** Parse a history file; blank or damaged lines are skipped. */
export function parseHistory(text: string): DaySummary[] {
  const out: DaySummary[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line) as Partial<DaySummary>
      if (row && typeof row.date === 'string' && typeof row.region === 'string') out.push(row as DaySummary)
    } catch {
      // ignore a damaged line rather than lose the rest of the file
    }
  }
  return out
}

/** Returns the file content with the summary appended, or null when that day and region are already recorded. */
export function appendSummary(existing: string, summary: DaySummary): string | null {
  if (parseHistory(existing).some((row) => row.date === summary.date && row.region === summary.region)) return null
  const base = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`
  return `${base}${JSON.stringify(summary)}\n`
}
