// ---------------------------------------------------------------------------
// Appends today's price summary for every scanned region to the history folder.
//
//   npm run history -- --data dist/data --out history
//
// Reads the files the scanner just wrote (index.json, bonuses.json and one file
// per region). A region is recorded at most once per UTC day; running this again
// on the same day changes nothing.
// ---------------------------------------------------------------------------

import fs from 'node:fs/promises'
import path from 'node:path'
import type { CompactBonusTable } from '../shared/bonuses.ts'
import { appendSummary, historyFileName, isRecordable, summarizeRegion } from '../shared/history.ts'
import type { DataIndex, RegionData } from '../shared/types.ts'

function parseArgs(argv: string[]): { data: string; out: string } {
  const args = { data: 'public/data', out: 'history' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = argv[i + 1]
    if ((a === '--data' || a === '--out') && value !== undefined) {
      args[a === '--data' ? 'data' : 'out'] = value
      i++
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: npm run history -- [--data <scan output dir>] [--out <history dir>]')
      process.exit(0)
    } else {
      throw new Error(`Unknown or incomplete argument ${a}`)
    }
  }
  return args
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await fs.readFile(file, 'utf8')) as T
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const index = await readJson<DataIndex>(path.join(args.data, 'index.json'))
  const table = await readJson<CompactBonusTable>(path.join(args.data, 'bonuses.json'))
  await fs.mkdir(args.out, { recursive: true })

  let added = 0
  for (const { region } of index.regions) {
    const data = await readJson<RegionData>(path.join(args.data, `${region}.json`))
    const check = isRecordable(data)
    if (!check.ok) {
      console.log(`[${region}] not recorded: ${check.reason}`)
      continue
    }
    const summary = summarizeRegion(data, table)
    const file = path.join(args.out, historyFileName(summary.date))
    let existing = ''
    try {
      existing = await fs.readFile(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    const next = appendSummary(existing, summary)
    if (next === null) {
      console.log(`[${region}] ${summary.date} is already recorded`)
      continue
    }
    await fs.writeFile(file, next, 'utf8')
    added++
    console.log(`[${region}] recorded ${summary.date} in ${file}: ${summary.listings} listings, ${Object.keys(summary.items).length} items`)
  }
  console.log(added > 0 ? `${added} summary line(s) added` : 'Nothing new to record')
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err)
  process.exit(1)
})
