import { useState } from 'react'
import { Segments } from '../../championship/Segments'
import { fmt } from '../../championship/standings'
import { strikeWays } from '../../methods/history'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { tip } from '../../ui/tip'
import { Ground } from './Ground'
import { POINTS_RULE, SHARED } from './Climb'
import { after, COUNTS, ORDER, pct, races, type Count, type Pick } from './figures'

type Way = 0 | 1 | 2

/** What a driver shows for one stat, counted one of the three ways. `short`: a career that ended before the race. */
function read(p: Pick, count: Count, way: Way, n: number) {
  const { starts, totals, at } = p.d, short = way === 2 && starts < n
  const done = way === 2 ? after(at[count], n) : totals[count], of = way === 2 ? Math.min(n, starts) : starts
  return { value: way === 1 ? done / of : done, done, of, short, text: way === 1 ? (done / of * 100).toFixed(1) : fmt(done) }
}

function said(all: Pick[], count: Count, way: Way, n: number): string {
  const word = COUNTS[count], rows = all.map(p => ({ p, ...read(p, count, way, n) })).filter(r => !r.short).sort((a, b) => b.value - a.value)
  if (!rows.length) return `None of them started ${races(n)}`
  const [a, b] = rows, tail = way === 2 ? ` after ${races(n)}` : ''
  if (!a.done) return `No ${word.noun(2)}${tail || ' yet'}`
  if (way === 1) return b && a.text === b.text ? `${a.p.short} and ${b.p.short} both ${word.share(pct(a.done, a.of))}` : `${a.p.short} ${word.share(pct(a.done, a.of))}`
  if (b && a.done === b.done) return `${a.p.short} and ${b.p.short} both have ${a.text} ${word.noun(a.done)}${tail}`
  return `${a.p.short} has ${rows.length > 1 ? 'the most: ' : ''}${a.text} ${word.noun(a.done)}${tail}`
}

/** Wins, podiums, poles and finishes in the points of the drivers picked, counted three ways. */
export function Ways({ all, count, n }: { all: Pick[]; count: Count; n: number }) {
  const [way, setWay] = useState<Way>(1), ways = ['In total', 'Share of starts', `After ${races(n)}`]
  const table = sheet(all, { Driver: p => p.d.person.name, Starts: p => p.d.starts, ...Object.fromEntries(ORDER.flatMap(c => [
    [COUNTS[c].title, (p: Pick) => p.d.totals[c]], [`${COUNTS[c].title} (% of starts)`, (p: Pick) => +(p.d.totals[c] / p.d.starts * 100).toFixed(1)], [`${COUNTS[c].title} after ${races(n)}`, (p: Pick) => after(p.d.at[c], n)]])) })
  return <Card eyebrow="Three ways to count" title={said(all, count, way, n)} table={table}
    actions={<Segments label="Counted" options={ways} value={ways[way]} change={v => setWay(ways.indexOf(v) as Way)}/>}>
    <div className="grid grid-cols-4 gap-x-9 gap-y-8 upto-1400:gap-x-6 upto-1280:grid-cols-2 upto-700:grid-cols-1">
      {ORDER.map(c => { const rows = all.map(p => ({ p, ...read(p, c, way, n) })), most = Math.max(...rows.map(r => r.value)), best = Math.max(-1, ...rows.filter(r => !r.short).map(r => r.value))
        return <section key={c} className="min-w-0">
          <div className="flex h-56 flex-col upto-700:h-43">
            <h3 className="text-[14.5px] font-bold">{COUNTS[c].title}</h3>
            <div className="mt-auto flex items-end justify-center gap-1.75 px-2.25">
              {rows.map(r => <div key={r.p.d.person.id} className="tint min-w-0 max-w-24 flex-1 text-center" style={r.p.style}
                {...tip({ who: r.p.d.person.name, big: way === 1 ? `${r.text} %` : `${r.text} ${COUNTS[c].noun(r.done)}`, say: way === 1 ? `${fmt(r.done)} of ${races(r.of)}` : `in ${races(r.of)}`, foot: r.short ? `The career ended after ${races(r.of)}` : undefined })}>
                <b className={`mb-1.5 block text-[14px] font-[720] tabular-nums ${r.value > 0 && r.value === best && all.length > 1 && !r.short ? 'text-(--fastest)' : ''}`}>{r.text}</b>
                <i className={`block rounded-t-[6px] bg-[linear-gradient(var(--series),color-mix(in_srgb,var(--series)_42%,transparent))] transition-[height] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none [--tall:158px] upto-700:[--tall:112px] ${r.short ? 'opacity-45' : ''}`}
                  style={{ height: `calc(var(--tall) * ${most ? Math.max(r.value / most, .012) : .012})` }}/></div>)}
            </div>
          </div>
          <Ground of={c} all={all}/>
          <div className="flex justify-center gap-1.75 px-2.25 pt-1">{rows.map(r => <span key={r.p.d.person.id} className="min-w-0 max-w-24 flex-1 text-center text-muted text-[11.5px] leading-[1.45] tabular-nums">
            <b className="-mx-1 block truncate text-ink text-[12px] font-[680] upto-1400:text-[11px]">{r.p.short}</b>{way === 1 ? `${fmt(r.done)} of ${fmt(r.of)}` : r.short ? `only ${fmt(r.of)}` : races(r.of)}</span>)}</div>
        </section> })}
    </div>
    <Method m={strikeWays} lead={`${way === 1 ? 'In % of their starts.' : way === 0 ? 'Over the whole career.' : 'Paler: a career that ended before.'}${all.length > 1 ? ' Purple: the highest.' : ''}`} notes={[
      ['Finishes in the points', POINTS_RULE],
      all.some(p => p.d.first < 1958) && ['Shared cars', SHARED],
    ]}/>
  </Card>
}
