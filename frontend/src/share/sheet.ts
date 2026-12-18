/* A card's table as a file: what is on screen, with the filters that are on. */

export type Cell = string | number | null | undefined
export type Sheet = { cols: string[]; rows: Cell[][] }

/** The table behind a chart: each column's name and how a row gives it. Worked out only when someone asks for the file. */
export const sheet = <T>(rows: readonly T[] | null | undefined, cols: Record<string, (row: T, i: number) => Cell | boolean>) => (): Sheet => {
  const all = (rows ?? []).map((r, i) => Object.values(cols).map(f => { const v = f(r, i)
    return typeof v === 'boolean' ? v ? 'yes' : 'no' : typeof v === 'number' ? Number.isFinite(v) ? Number(v.toFixed(4)) : null : v }))
  // a column nothing is in (no reason to give, no range this season) is left out
  return pick({ cols: Object.keys(cols), rows: all }, k => all.some(r => r[k] != null && r[k] !== ''))
}
const pick = (s: Sheet, keep: (column: number) => boolean): Sheet => ({ cols: s.cols.filter((_, k) => keep(k)), rows: s.rows.map(r => r.filter((_, k) => keep(k))) })
/** Several tables of the same columns under each other. */
export const stack = (...all: (() => Sheet)[]) => (): Sheet => { const s = all.map(f => f()); return { cols: s[0]?.cols ?? [], rows: s.flatMap(x => x.rows) } }

// ---- a table on the page

/** Before the label of a cell that holds only a mark (a bar, an icon). */
const MARK = '\u0000'
/** A cell's words: parts that stand beside each other without a space are kept apart. A cell of only a mark gives the mark's label;
 *  `data-cell` on a cell says it outright. */
function wordsOf(cell: HTMLElement): string {
  if (cell.dataset.cell != null) return cell.dataset.cell
  const parts: string[] = [], walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT, n => {
    const el = n.parentElement!
    return el.closest('[data-screen], dialog, [data-ghost]') || !el.getClientRects().length ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
  let before: Node | null = null
  while (walk.nextNode()) {
    const t = walk.currentNode.nodeValue ?? ''
    if (!t.trim()) { if (parts.length) parts.push(' '); continue }
    const el = walk.currentNode.parentElement!
    if (before && before !== el && !/\s$/.test(parts.at(-1) ?? '') && !/^[\s%,.:;)]/.test(t)) parts.push(el.closest('small') || before instanceof Element && before.closest('small') ? ' · ' : ' ')
    parts.push(t); before = el
  }
  const text = parts.join('').replace(/\s+/g, ' ').replace(/(· )+·/g, '·').trim()
  if (text) return text
  const mark = cell.querySelector('[aria-label], [aria-description]') ?? cell
  return cell.firstElementChild ? MARK + (mark.getAttribute('aria-label') ?? mark.getAttribute('aria-description') ?? '').trim() : ''
}

const NUMBER = /^([+−±-]?)(\d{1,3}(?:[ ,]\d{3})+|\d+|(?=\.\d))(\.\d+)?\s*(%|s\/lap|s|km\/h|ms|km|m|rpm|°C|pts?|points|laps?|places?)?$/
const NONE = /^[–—-]?$/

/** A column of figures becomes numbers; a unit they all share goes into its heading. A column of nothing but bars is left out, and
 *  "Best" in a column of gaps is a gap of nothing. */
function tidy({ cols, rows }: Sheet): Sheet {
  const out = { cols: [...cols], rows: rows.map(r => [...r]) }, bars = new Set<number>()
  cols.forEach((_, k) => {
    let cells = rows.map(r => String(r[k] ?? ''))
    if (cells.some(c => c.startsWith(MARK))) {
      const short = cells.every(c => c === '' || c.startsWith(MARK) && c.length > 1 && c.length < 25)
      cells = cells.map(c => c.startsWith(MARK) ? short ? c.slice(1) : '' : c)
      if (cells.every(c => !c)) bars.add(k)
      out.rows.forEach((r, i) => { r[k] = cells[i] })
    }
    if (cells.includes('Best') && cells.every(c => c === 'Best' || NONE.test(c) || NUMBER.test(c))) cells = cells.map(c => c === 'Best' ? '0' : c)
    const filled = cells.filter(c => !NONE.test(c))
    const read = filled.map(c => c.match(NUMBER))
    if (!filled.length || read.some(m => !m)) { out.rows.forEach(r => { if (NONE.test(String(r[k] ?? ''))) r[k] = null }); return }
    const units = new Set(read.map(m => m![4] ?? ''))
    if (units.size > 1) return
    const unit = [...units][0]
    out.rows.forEach((r, i) => { const m = cells[i].match(NUMBER); r[k] = m ? Number((m[1] && !'+±'.includes(m[1]) ? '-' : '') + (m[2].replace(/[ ,]/g, '') || '0') + (m[3] ?? '')) : null })
    if (unit && !out.cols[k].includes(unit)) out.cols[k] = `${out.cols[k]} (${unit})`.trim()
  })
  // a column without a name and without a word says nothing
  return pick(out, k => !bars.has(k) && (!!out.cols[k] || out.rows.some(r => r[k] != null && r[k] !== '')))
}

function readOne(table: HTMLTableElement): Sheet {
  const grid = (trs: HTMLTableRowElement[]) => {
    const g: string[][] = trs.map(() => [])
    trs.forEach((tr, y) => { let x = 0
      for (const c of tr.cells) {
        while (g[y][x] !== undefined) x++
        const text = wordsOf(c)
        for (let dy = 0; dy < c.rowSpan; dy++) for (let dx = 0; dx < c.colSpan; dx++) if (g[y + dy]) g[y + dy][x + dx] = dx && c.colSpan > 1 && y + dy >= 0 && !tr.closest('thead') ? '' : text
        x += c.colSpan
      } })
    return g
  }
  const seen = (tr: HTMLTableRowElement) => tr.getClientRects().length > 0
  const trs = [...table.rows].filter(seen), heads = trs.filter(tr => tr.closest('thead') || ![...tr.cells].some(c => c.tagName === 'TD')), body = trs.filter(tr => !heads.includes(tr))
  const h = grid(heads), rows = grid(body), n = Math.max(0, ...h.map(r => r.length), ...rows.map(r => r.length))
  const cols = Array.from({ length: n }, (_, x) => [...new Set(h.map(r => (r[x] ?? '').replace(MARK, '')).filter(Boolean))].join(' · ') || (x === 0 && !h.length ? 'name' : ''))
  return { cols: cols.map(c => c === '#' ? 'place' : c), rows: rows.map(r => Array.from({ length: n }, (_, x) => r[x] ?? '')) }
}

/** The table a card shows. Tables with the same columns belong together; of several others the largest counts. */
export function readTable(card: HTMLElement): Sheet {
  const all = [...card.querySelectorAll('table')].filter(t => t.getClientRects().length && !t.closest('dialog, [data-ghost]')).map(readOne).filter(s => s.rows.length)
  const groups = new Map<string, Sheet>()
  for (const s of all) { const k = s.cols.join('|'), g = groups.get(k); if (g) g.rows.push(...s.rows); else groups.set(k, s) }
  const best = [...groups.values()].sort((a, b) => b.rows.length * b.cols.length - a.rows.length * a.cols.length)[0]
  return tidy(best ?? { cols: [], rows: [] })
}

// ---- the file

const quote = (v: Cell) => {
  // a spreadsheet reads text that starts with a sign as a sum
  const s = v == null ? '' : typeof v === 'string' && /^[=+@−-]/.test(v) ? ' ' + v : String(v)
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}
export const csv = (s: Sheet, about: string[]) => '﻿' + [s.cols, ...s.rows, [], ...about.map(a => [a])].map(r => r.map(quote).join(',')).join('\r\n') + '\r\n'
export const tsv = (s: Sheet) => [s.cols, ...s.rows].map(r => r.map(v => String(v ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n')

export function save(content: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(content); a.download = name
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
