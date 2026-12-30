import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { Record as Detail } from '../api/types/record'
import type { Records } from '../api/types/records'
import { useApi } from '../api/useApi'
import { TEAM_TONE } from '../analysis/picked'
import { Segments } from '../championship/Segments'
import { fmt } from '../championship/standings'
import { recordSkyline } from '../methods/history'
import { HistoryNav } from '../nav/ViewNav'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ErrorState, Loading } from '../ui/States'
import { useTitle } from '../ui/title'
import { about, date, detail, figure, forYears, gp, inWords, named, outOf, place, said, short, tint, verb, yearsBetween, type Entry, type Kind } from './figures'
import { Firsts } from './Firsts'
import { Quickest } from './Quickest'
import { Skyline } from './Skyline'
import { notes, Wall } from './Wall'

const ONE: Record<Kind, string> = { drivers: 'every career', constructors: 'every constructor', engines: 'every engine maker', nations: 'every nation' }

/** The records since 1950: what the latest races changed, one record through the years, the ages and the fewest starts, and all of them as tiles. */
export function RecordsPage({ kind }: { kind: Kind }) {
  const state = useApi(signal => api.records(kind, signal), [kind])
  useTitle('Records')
  const asOf = state.status === 'ok' ? state.data.as_of : null
  return <main className="gap-[clamp(22px,2vw,32px)] grid" aria-labelledby="records-title">
    <header><p className="eyebrow">History{asOf && ` · after the ${asOf.name} ${asOf.season}`}</p>
      <h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="records-title">Records</h1></header>
    <HistoryNav at={`record-${kind}`}/>
    {state.status === 'loading' ? <Loading shape="lines"/> : state.status === 'error' ? <Card><ErrorState message={state.error.status === 404 ? 'The records are not worked out yet.' : 'The records could not be loaded.'} retry={() => location.reload()}/></Card>
      : <Page kind={kind} d={state.data}/>}
  </main>
}

function Page({ kind, d }: { kind: Kind; d: Records }) {
  const [search, setSearch] = useSearchParams(), top = useRef<HTMLDivElement>(null)
  const asked = search.get('record'), r = d.records.find(x => x.id === asked) ?? d.records[0]
  const choose = (id: string) => { setSearch(q => { const n = new URLSearchParams(q); if (id === d.records[0].id) n.delete('record'); else n.set('record', id); return n }, { replace: true, preventScrollReset: true })
    top.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }
  const detailed = useApi(signal => api.record(kind, r.id, signal), [kind, r.id])
  return <>
    <News kind={kind} d={d} choose={choose}/>
    <div ref={top} className="scroll-mt-24">{detailed.status === 'loading' ? <Card eyebrow={r.title}><Loading shape="lines"/></Card> : detailed.status === 'error' ? <Card eyebrow={r.title}><ErrorState message="The record could not be loaded." retry={() => location.reload()}/></Card>
      : <RecordCard key={detailed.data.record.id} kind={kind} d={detailed.data} asOf={d.as_of}/>}</div>
    <div className={d.firsts.length ? 'gap-[inherit] grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] upto-1280:grid-cols-[minmax(0,1fr)]' : ''}>
      {d.firsts.length > 0 && <Firsts firsts={d.firsts}/>}<Quickest kind={kind} all={d.quickest}/></div>
    <Wall kind={kind} records={d.records} open={r.id} choose={choose}/>
  </>
}

/** What the latest races changed, and the record that is nearest to a new holder. */
function News({ kind, d, choose }: { kind: Kind; d: Records; choose: (id: string) => void }) {
  if (!d.news.length) return null
  return <section aria-label="What the latest races changed" className="card p-0! grid grid-flow-col auto-cols-fr overflow-hidden upto-1280:grid-flow-row upto-1280:grid-cols-2 upto-700:grid-cols-1">{d.news.map((n, i) => {
    const value = inWords(n.unit, n.value), what = n.with?.kind === 'team' ? ` with ${teamDisplayName(n.with.name, d.as_of.season)}` : ''
    return <button key={n.record} type="button" onClick={() => choose(n.record)} {...about(kind, n.person)}
      className={`px-6.5 py-5 flex flex-col items-start border-0 border-solid border-line bg-transparent text-left text-ink cursor-pointer transition-colors duration-200 hover:bg-surface ${i ? 'border-l upto-1280:odd:border-l-0 upto-1280:nth-[n+3]:border-t upto-700:border-l-0 upto-700:border-t upto-700:nth-[n+3]:hidden' : ''}`}>
      <span className="eyebrow gap-2 flex items-center"><i className={`${TEAM_TONE} size-2 flex-none rounded-full bg-(--c)`} style={tint(kind, n.person)}/>{n.event ? `${place(n.event)} · ${n.what}` : 'Next one close'}</span>
      <b className="block mt-1.75 mb-0.5 text-[17px] font-bold leading-snug">{n.title}</b>
      <span className="block text-muted text-[13.5px] leading-normal">{n.what === 'close' ? `${said(kind, n.person, short)} ${verb(kind, 'needs', 'need')} ${fmt(n.missing!)} more${what}` : n.what === 'new' ? `${said(kind, n.person)}, ${value}${n.before ? `. Before: ${short(kind, n.before.person)}, ${n.before.value.years ?? fmt(n.before.value.value)}` : ''}` : `${said(kind, n.person)}, now ${value}`}</span>
    </button> })}</section>
}

function RecordCard({ kind, d, asOf }: { kind: Kind; d: Detail; asOf: Records['as_of'] }) {
  const r = d.record as Entry, last = r.reigns.length - 1
  const [by, setBy] = useState('By year'), [reign, setReign] = useState(last)
  const x = r.reigns[reign], now = reign === last, before = r.reigns[reign - 1], [big, small] = now ? figure(r.unit, r.holder.value) : figure(r.unit, x.value)
  const held = r.reigns.map((y, i) => ({ y, i, years: yearsBetween(y.from, y.to ?? asOf) })).sort((a, b) => b.years - a.years)[0]
  const title = last === 0 ? `Nobody but ${said(kind, r.holder.person)} ${verb(kind, 'has', 'have')} held it` : held.i === last ? `${said(kind, r.holder.person)} ${verb(kind, 'has', 'have')} held it for ${forYears(held.years)}, longer than anyone` : held.years < 1 ? 'The record nobody kept for a year' : `The record nobody kept for longer than ${forYears(held.years)}`
  const along = kind === 'drivers' ? 'By starts' : 'By races', names = r.equal.map(p => short(kind, p))
  return <Card eyebrow={`${r.title} · ${ONE[kind]} since 1950`} title={title} className="upto-700:[&>.card-head]:grid"
    actions={d.careers && <Segments label="Draw" options={['By year', along]} value={by} change={v => { setBy(v); setReign(last) }}/>}
    table={sheet(r.reigns, { Record: () => r.title, Holder: y => named(kind, y.person), From: y => `${y.from.name} ${y.from.season}`, To: y => y.to ? `${y.to.name} ${y.to.season}` : 'today', Figure: y => inWords(r.unit, y === r.reigns[last] ? r.holder.value : y.value) })}>
    <div className="gap-11 grid grid-cols-[minmax(0,1fr)_340px] upto-1280:grid-cols-[minmax(0,1fr)] upto-1280:gap-7">
      <Skyline kind={kind} r={r} careers={d.careers} asOf={asOf} chosen={reign} choose={i => setReign(i === reign ? last : i)} byStarts={by === along && !!d.careers}/>
      <div>
        <p className="text-[104px] font-extralight leading-[.95] tracking-[-.05em] tabular-nums upto-700:text-[84px]" style={big.length > 5 ? { fontSize: big.length > 7 ? 68 : 84 } : undefined}>{big}{(small || now && outOf(r)) && <small className="ml-2 text-muted text-[17px] font-normal tracking-normal">{small || outOf(r)}</small>}</p>
        <p className="mt-2.5 text-[21px] font-[750]" {...about(kind, x.person)}>{named(kind, x.person)}{now && (r.holder.with || r.holder.from) && <span className="ml-2 text-muted text-[13.5px] font-medium">{detail(kind, r)}</span>}</p>
        <p className="mb-4.5 text-muted text-[13.5px] leading-normal">{now ? 'Record holder since' : 'Held it from'} the {gp(x.from)}, {date(x.from)}{x.to && <> to the {gp(x.to)}, {date(x.to)}</>}.{before && ` Taken from ${said(kind, before.person)}.`}{now && names.length > 0 && ` Equalled later by ${names.length > 3 ? `${names.length} others` : names.join(' and ')}.`}
          {!now && <button type="button" className="ml-2 p-0 border-0 bg-transparent text-ink font-[650] cursor-pointer hover:underline" onClick={() => setReign(last)}>Back to today</button>}</p>
        <ol>{d.places.slice(0, 7).map(p => { const [a, b] = figure(r.unit, p.value)
          return <li key={p.person.id} {...about(kind, p.person)} className="py-2.25 gap-3 border-t border-line grid grid-cols-[20px_4px_minmax(0,1fr)_auto] items-center text-[14px] font-[650]"><span className="text-muted text-[12.5px] font-medium tabular-nums">{p.place}</span>
            <i className={`${TEAM_TONE} w-1 h-4.5 rounded-[3px] bg-(--c)`} style={tint(kind, p.person)}/><span className="truncate">{named(kind, p.person)}{p.person.racing && <em className="ml-2 text-better text-[11.5px] not-italic font-semibold">racing</em>}</span>
            <b className="text-[20px] font-light tracking-[-.02em] tabular-nums">{a}{b && <small className="ml-1 text-muted text-[12px] tracking-normal">{b.replace(/^years? /, '· ').replace(/ days?$/, ' d')}</small>}</b></li> })}</ol>
      </div>
    </div>
    <Method m={recordSkyline} lead={by === along && d.careers ? `Across: ${kind === 'drivers' ? 'races started' : 'races'}. Filled: they held the record once.` : last ? 'White dot: the record changes hands. Dotted: it stands, though the holder has stopped adding to it. Click a name in the strip for that reign.' : 'Dotted: it stands.'} notes={notes(kind, [r])}/>
  </Card>
}
