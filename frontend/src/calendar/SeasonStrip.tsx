import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { Rules } from '../api/types/calendar-venues'
import { Segments } from '../championship/Segments'
import { tip } from '../ui/tip'
import { WEEKENDS, weekendClimate, weekendLabel, weekendMonth } from './builderApi'
import { ZONES, ZONE_COLOUR, zone } from './CalendarViews'
import { short, tileName, vColour } from './names'
import { WHY, bestFits, legKm, shape, type Fit, type Race, type Venues } from './plan'

export type View = 'Region' | 'Travel' | 'Climate'
export type Row = { year: number; races: Race[] }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const HATCH = 'bg-[repeating-linear-gradient(135deg,var(--line)_0_1.5px,transparent_1.5px_7px)]'
export const km = (x: number) => Math.round(x).toLocaleString('en-GB') + ' km'
const signed = (x: number) => (x < 0 ? '−' : '+') + km(Math.abs(x))

/** The 42 weekends of a season, one full row for each year until every circuit has had its turn. A race that is the same as in
 *  Year 1 is pale in the later rows, a shared weekend is outlined through all of them. In the builder: `target` is the weekend
 *  the next circuit goes to, `answers` what the picked circuit would do on each weekend, and races are dragged. */
export function SeasonStrip({ rows, venues, rules, view, shared, target, picked, answers, open, onRace, onFree, onDrop }: {
  rows: Row[]; venues: Venues; rules: Rules; view: View; shared: (id: string) => boolean
  target?: number | null; picked?: number | null; answers?: Fit[] | null; open?: Set<number>
  onRace?: (weekend: number) => void; onFree?: (weekend: number) => void; onDrop?: (from: number, to: number) => void
}) {
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null)
  // a row that has just opened says so until the next change
  const count = useRef(rows.length), [fresh, setFresh] = useState<number | null>(null), key = JSON.stringify(rows)
  useEffect(() => { setFresh(rows.length > count.current ? rows.length : null); count.current = rows.length }, [key, rows.length])
  const first = rows[0]?.races ?? [], at = rows.map(r => new Map(r.races.map(x => [x.weekend, x.circuit])))
  const { runs, rest } = shape(first.map(r => r.weekend)), tall = rows.length === 1 ? 'h-36' : rows.length === 2 ? 'h-31' : 'h-27'
  // the same weekend shared in every row is outlined once through all of them
  const through = WEEKENDS.filter(w => { const ids = at.map(m => m.get(w)); return rows.length > 1 && ids.every(id => id && shared(id)) && new Set(ids).size > 1 })
  const most = Math.max(1, ...first.map((r, k) => k ? legKm(first[k - 1].circuit, r.circuit, venues) : 0))
  const colour = (row: Row, r: Race, k: number) => { const v = venues.get(r.circuit)
    if (view === 'Region') return vColour(v)
    if (view === 'Travel') return `color-mix(in srgb, #ff7a3d ${Math.round(15 + (k ? legKm(row.races[k - 1].circuit, r.circuit, venues) : 0) / most * 85)}%, #2b3140)`
    const c = weekendClimate(v, r.weekend)
    return !c ? '#5b6170' : c.status === 'blocked' ? '#e5484d' : c.status === 'warn' ? '#e0a21a' : '#14b89a' }
  const adds = (answers ?? []).flatMap(f => f.add != null ? [Math.max(0, f.add)] : []), top = Math.max(1, ...adds), least = Math.min(...adds), alike = top - least < 1, best = new Set(answers ? bestFits(answers, first.map(r => ({ circuits: [r.circuit], weekend: r.weekend }))).filter(f => f.add! <= least + 1).map(f => f.weekend) : [])
  const months = WEEKENDS.filter(w => w === 1 || weekendMonth(w) !== weekendMonth(w - 1))
  const line = 'grid grid-cols-[64px_repeat(42,minmax(0,1fr))] gap-x-1 upto-700:grid-cols-[46px_repeat(42,minmax(0,1fr))]'
  const marks: { from: number; to: number; text: string; tone?: string; low?: boolean }[] = [
    ...runs.filter(r => r.length > 1).map(r => ({ from: r[0], to: r.at(-1)!, text: r.length === 2 ? 'double' : r.length === 3 ? 'triple' : `${r.length} in a row`, tone: r.length > rules.max_in_a_row ? 'text-(--error,#ff5a5f)' : undefined })),
    ...(rest.length ? [{ from: rest[0], to: rest.at(-1)!, text: rest.length >= rules.summer_break_weekends ? 'summer break' : `summer break: ${rules.summer_break_weekends} free weekends needed`, ...(rest.length < rules.summer_break_weekends && { tone: 'text-(--error,#ff5a5f)', low: true }) }] : [])]
  return <div className="overflow-x-auto pb-1 [scrollbar-width:thin]"><div className="min-w-[940px]">
    <div className={`${line} text-muted text-[12px] font-semibold`}>{months.map(w => <span key={w} className="whitespace-nowrap" style={{ gridColumn: w + 1 }}>{MON[weekendMonth(w)]}</span>)}</div>
    {answers && <div className={`${line} h-15 mt-1 items-end`} aria-hidden="true">{answers.map(f => f.add != null && <i key={f.weekend} className={`mx-0.5 rounded-[3px] ${best.has(f.weekend) ? 'bg-better' : f.add <= least + 1 ? 'bg-[color-mix(in_srgb,var(--better)_55%,transparent)]' : 'bg-ink-34'}`} style={{ gridColumn: f.weekend + 1, height: `${alike ? 30 : Math.max(7, Math.max(0, f.add) / top * 100)}%` }}/>)}</div>}
    <div className="relative mt-2">
      <AnimatePresence initial={false}>{rows.map((row, y) => <motion.div key={row.year} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: .42, ease: [.23, .75, .22, 1] }} className="overflow-clip [overflow-clip-margin:6px]">
        <div className={`${line} ${y ? 'pt-2.5' : ''}`}>
          <p className="self-center text-[13.5px] font-[650] upto-700:text-[12px]">Year {row.year}{fresh === row.year && <small className="block text-better text-[11.5px] font-bold">new row</small>}</p>
          {WEEKENDS.map(w => { const id = at[y].get(w), f = answers?.[w - 1]
            if (!id) { const closed = f ? f.add == null : open ? !open.has(w) : false, on = target === w && !answers
              return <button key={w} type="button" tabIndex={onFree && !y ? 0 : -1} disabled={!onFree} aria-disabled={closed || undefined} aria-label={weekendLabel(w)}
                className={`${tall} rounded-lg grid place-items-center text-[17px] font-light transition-[background,box-shadow] ${closed && onFree ? `${HATCH} bg-ink-2` : 'bg-ink-3'} ${onFree && !closed ? 'cursor-pointer hover:bg-ink-10' : 'cursor-default'} ${on || (over === w && !closed) || best.has(w) ? 'bg-[color-mix(in_srgb,var(--better)_24%,transparent)] [box-shadow:inset_0_0_0_2px_var(--better)] text-better' : f?.add != null ? 'bg-[color-mix(in_srgb,var(--better)_9%,transparent)] [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--better)_40%,transparent)] text-transparent hover:text-better' : 'text-transparent'}`}
                {...tip(f?.why.length ? { who: weekendLabel(w), why: f.why.map(x => WHY[x]).join('; ') + '.' } : f?.add != null ? { who: weekendLabel(w), big: signed(f.add), say: 'a season', go: 'put it here' }
                  : closed && onFree ? { who: weekendLabel(w), why: 'A race here would break a rule.' } : onFree ? { who: weekendLabel(w), go: 'choose a circuit for it' } : weekendLabel(w))}
                onDragOver={e => { if (drag != null && onDrop) { e.preventDefault(); setOver(w) } }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); setOver(null); if (drag != null) onDrop?.(drag, w); setDrag(null) }}
                onClick={() => { if (!closed) onFree?.(w) }}>+</button> }
            const v = venues.get(id), k = row.races.findIndex(r => r.weekend === w), same = y > 0 && at[0].get(w) === id, mine = shared(id), name = tileName(v, id), leg = k > 0 ? legKm(row.races[k - 1].circuit, id, venues) : 0, c = weekendClimate(v, w)
            return <button key={w} type="button" draggable={!!onDrop} disabled={!onRace} onClick={() => onRace?.(w)}
              className={`${tall} group rounded-lg relative pt-1.5 pb-2 grid grid-rows-[auto_1fr] justify-items-center text-white text-left transition-[opacity,background,box-shadow,scale] ${onRace ? 'cursor-pointer hover:brightness-110' : 'cursor-default'} ${onDrop ? 'active:cursor-grabbing' : ''} ${same ? 'opacity-45 light:opacity-55 disabled:opacity-45 light:disabled:opacity-55' : 'disabled:opacity-100'} ${answers && picked !== w ? 'brightness-60 light:brightness-95 light:opacity-60' : ''} ${picked === w || over === w ? '[box-shadow:0_0_0_2px_var(--canvas),0_0_0_4px_var(--text)]' : mine && !through.includes(w) ? '[box-shadow:0_0_0_2px_var(--text)]' : ''} ${drag === w ? 'scale-95 opacity-50' : ''} bg-(--c)`}
              style={{ '--c': colour(row, { circuit: id, weekend: w }, k) } as CSSProperties}
              {...tip({ who: v?.name ?? id, side: `Round ${k + 1}`, text: weekendLabel(w), rows: [...(k > 0 ? [['From ' + short(venues.get(row.races[k - 1].circuit)), km(leg)] as [string, string]] : []), ...(c ? [['Usual high', `${c.tmax_median.toFixed(0)} °C`] as [string, string]] : [])], flag: c?.why.join(' · ') || undefined, foot: onDrop ? 'Drag it to another weekend, or onto a race to change places.' : undefined })}
              onDragStart={e => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; setDrag(w) }} onDragEnd={() => { setDrag(null); setOver(null) }}
              onDragOver={e => { if (drag != null && drag !== w && onDrop) { e.preventDefault(); setOver(w) } }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); setOver(null); if (drag != null && drag !== w) onDrop?.(drag, w); setDrag(null) }}>
              <small className="text-[11.5px] font-bold tabular-nums leading-none">{k + 1}</small>
              <b className="self-end [writing-mode:vertical-rl] rotate-180 whitespace-nowrap font-[720] leading-[1.35] max-h-full overflow-hidden" style={{ fontSize: name.size }}>{name.text}</b>
            </button> })}
        </div></motion.div>)}</AnimatePresence>
      {through.length > 0 && <div className={`${line} absolute -inset-y-1 inset-x-0 pointer-events-none`}>{through.map(w => <i key={w} className="-mx-0.75 rounded-[11px] border-2 border-ink" style={{ gridColumn: w + 1, gridRow: 1 }}/>)}</div>}
    </div>
    <div className={`${line} mt-2 min-h-7`}>{marks.map(m => <span key={m.text + m.from} className={`-mx-px border-t border-line pt-1 text-center text-[11.5px] whitespace-nowrap justify-self-stretch flex justify-center ${m.tone ?? 'text-muted'}`} style={{ gridColumn: `${m.from + 1} / ${m.to + 2}`, gridRow: m.low ? 2 : 1 }}><span>{m.text}</span></span>)}</div>
  </div></div>
}

export function ViewSwitch({ view, setView }: { view: View; setView: (v: View) => void }) {
  return <Segments label="Colour by" options={['Region', 'Travel', 'Climate'] as const} value={view} change={setView}/>
}

/** What the colours of the strip mean. */
export function StripKey({ view, races, venues, turns }: { view: View; races: Race[]; venues: Venues; turns: boolean }) {
  const used = ZONES.filter(z => races.some(r => { const v = venues.get(r.circuit); return v && zone(v.country) === z }))
  const keys: [string, string][] = view === 'Region' ? used.map(z => [ZONE_COLOUR[z], z]) : view === 'Travel' ? [['#3b3a42', 'near the race before'], ['#ff7a3d', 'the longest trip']] : [['#14b89a', 'fine'], ['#e0a21a', 'heat warning'], ['#e5484d', 'snow or frost']]
  return <p className="mt-3 gap-x-4.5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{keys.map(([c, t]) => <span key={t} className="gap-1.5 inline-flex items-center"><i className="size-2.5 rounded-[3px]" style={{ background: c }}/>{t}</span>)}
    {turns && <><span className="gap-1.5 inline-flex items-center"><i className="size-2.5 rounded-[3px] border-2 border-ink"/>a shared weekend</span><span>pale: the same race as in Year 1</span></>}</p>
}
