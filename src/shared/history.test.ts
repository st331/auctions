import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import type { CompactBonusTable } from './bonuses.ts'
import { appendSummary, historyFileName, isRecordable, parseHistory, summarizeRegion } from './history.ts'
import { CURRENT_SEASON } from './season.ts'
import type { RegionData } from './types.ts'

const table = JSON.parse(fs.readFileSync(new URL('./vendor/bonuses.compact.json', import.meta.url), 'utf8')) as CompactBonusTable

const HERO_1 = 12841 // Hero 1/6 -> heroic
const MYTH_2 = 12850 // Myth 2/6 -> mythic
const VET_1 = 12825 // Veteran 1/6 -> lfr
const SOCKET = 13668
const g = (gold: number) => gold * 10000

function region(over: Partial<RegionData> = {}): RegionData {
  return {
    region: 'eu',
    season: CURRENT_SEASON.id,
    generatedAt: '2026-12-27T00:03:11.000Z',
    tokenPrice: g(381681),
    realms: {
      '1': { id: 1, names: ['Silvermoon'], slugs: ['silvermoon'], lastModified: 'Sat, 26 Dec 2026 23:21:13 GMT' },
      '2': { id: 2, names: ['Kazzak'], slugs: ['kazzak'], lastModified: 'Sat, 26 Dec 2026 23:21:14 GMT' },
    },
    auctions: [
      { id: 1, cr: 1, item: 271441, buyout: g(900), b: [HERO_1] },
      { id: 2, cr: 1, item: 271441, buyout: g(500) + 4999, b: [HERO_1, SOCKET] },
      { id: 3, cr: 2, item: 271441, buyout: g(700), b: [HERO_1] },
      { id: 4, cr: 2, item: 271441, buyout: g(1200), b: [HERO_1, SOCKET] },
      { id: 5, cr: 2, item: 271441, buyout: g(500000), b: [MYTH_2] },
      { id: 6, cr: 1, item: 271638, buyout: g(40), b: [VET_1] },
      { id: 7, cr: 1, item: 271638, buyout: g(60), b: [VET_1] },
      { id: 8, cr: 1, item: 271638, buyout: g(1000), b: [VET_1] },
      { id: 9, cr: 1, item: 999999, buyout: g(1), b: [HERO_1] }, // not a season item
      { id: 10, cr: 1, item: 271444, buyout: g(5) }, // no bonus ids -> no difficulty -> counted, not bucketed
    ],
    stats: { realmsTotal: 2, realmsFetched: 2, realmsReused: 0, realmsFailed: 0, durationMs: 1000 },
    ...over,
  }
}

describe('summarizeRegion', () => {
  it('reports listings, cheapest, median and cheapest socketed price per item and difficulty', () => {
    const s = summarizeRegion(region(), table)
    expect(s.date).toBe('2026-12-27')
    expect(s.region).toBe('eu')
    expect(s.season).toBe(CURRENT_SEASON.id)
    expect(s.token).toBe(381681)
    expect(s.snapshot).toBe('2026-12-26T23:21:14.000Z')
    expect(s.listings).toBe(9)
    // heroic helms: 500 (socket), 700, 900, 1200 (socket) -> median of 700 and 900
    expect(s.items['271441']?.heroic).toEqual({ n: 4, min: 500, med: 800, sock: 500 })
    expect(s.items['271441']?.mythic).toEqual({ n: 1, min: 500000, med: 500000 })
    expect(s.items['271441']?.lfr).toBeUndefined()
    expect(s.items['271638']?.lfr).toEqual({ n: 3, min: 40, med: 60 })
    expect(s.items['271444']).toBeUndefined()
    expect(s.items['999999']).toBeUndefined()
  })

  it('keeps a stable key order so daily lines are comparable', () => {
    const s = summarizeRegion(region(), table)
    expect(Object.keys(s)).toEqual(['date', 'region', 'season', 'generatedAt', 'snapshot', 'token', 'listings', 'items'])
    // items follow the season's order (mail helm before the neck), difficulties low to high
    expect(Object.keys(s.items)).toEqual(['271441', '271638'])
    expect(Object.keys(s.items['271441'] ?? {})).toEqual(['heroic', 'mythic'])
  })

  it('omits optional fields that are unknown', () => {
    const s = summarizeRegion(region({ tokenPrice: undefined, realms: {} }), table)
    expect('token' in s).toBe(false)
    expect('snapshot' in s).toBe(false)
  })
})

describe('isRecordable', () => {
  const now = new Date('2026-12-27T00:10:00Z')
  it('accepts a fresh, complete scan', () => {
    expect(isRecordable(region(), now)).toEqual({ ok: true })
  })
  it('rejects data kept from an older scan', () => {
    expect(isRecordable(region({ generatedAt: '2026-12-26T12:00:00.000Z' }), now).ok).toBe(false)
  })
  it('rejects scans with no listings or with too many failed realms', () => {
    expect(isRecordable(region({ auctions: [] }), now).ok).toBe(false)
    expect(isRecordable(region({ stats: { realmsTotal: 90, realmsFetched: 80, realmsReused: 0, realmsFailed: 10, durationMs: 1 } }), now).ok).toBe(false)
    expect(isRecordable(region({ stats: { realmsTotal: 90, realmsFetched: 82, realmsReused: 0, realmsFailed: 8, durationMs: 1 } }), now).ok).toBe(true)
  })
})

describe('history file', () => {
  it('names files by month', () => {
    expect(historyFileName('2026-12-27')).toBe('2026-12.ndjson')
  })
  it('appends one line per day and region, and only once', () => {
    const eu = summarizeRegion(region(), table)
    const us = summarizeRegion(region({ region: 'us' }), table)
    const first = appendSummary('', eu)
    expect(first).not.toBeNull()
    expect(first?.endsWith('\n')).toBe(true)
    const second = appendSummary(first as string, us)
    expect((second as string).trimEnd().split('\n').length).toBe(2)
    expect(appendSummary(second as string, eu)).toBeNull()
    expect(appendSummary(second as string, us)).toBeNull()
    const nextDay = summarizeRegion(region({ generatedAt: '2026-12-28T00:02:00.000Z' }), table)
    const third = appendSummary(second as string, nextDay) as string
    expect(parseHistory(third).map((r) => `${r.date} ${r.region}`)).toEqual(['2026-12-27 eu', '2026-12-27 us', '2026-12-28 eu'])
  })
  it('repairs a missing trailing newline and skips damaged lines', () => {
    const eu = summarizeRegion(region(), table)
    const damaged = `not json\n${JSON.stringify(eu)}`
    const out = appendSummary(damaged, summarizeRegion(region({ region: 'us' }), table)) as string
    expect(out.split('\n').length).toBe(4) // damaged line, eu, us, trailing empty
    expect(parseHistory(out).length).toBe(2)
  })
})
