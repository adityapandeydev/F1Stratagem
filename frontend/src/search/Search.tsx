import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { getJson } from '../api/client'
import type { SearchIndex } from '../api/types/search-index'
import { ICONS } from '../analysis/views'
import { colour } from '../championship/standings'
import { Drawing } from '../ui/Drawing'
import { find, prepare, type Hit, type Prepared, type Tile } from './find'
import { fold, marked, wordsOf } from './words'
import { visits, type Visit } from './visited'

const TRY = ['ver monaco 2023', 'senna', 'monza', 'mclaren 1988', 'tyre wear', 'closest grids']

let index: Promise<Prepared> | undefined
/** The names, fetched once a visit; after a failure the next opening asks again. */
const names = () => index ??= getJson<SearchIndex>('/api/v1/search/index').then(prepare).catch(e => { index = undefined; throw e })

/** What kind of page an address is, for the pages the reader was on. */
function kindOf(to: string) {
  const [, a, b, c, d] = to.split(/[/?]/)
  if (a === 'history') return b === 'drivers' && c ? 'Driver' : b === 'circuits' && c ? 'Circuit' : b === 'seasons' && c ? d && Number(d) ? 'Race result' : 'Season' : 'History'
  return ({ analysis: 'Analysis', championship: 'Championship', calendar: 'Calendar', laps: 'Lap explorer', community: 'Community', ratings: 'Ratings', methods: 'How we measure' } as Record<string, string>)[a] ?? 'Page'
}
function when(at: number) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0), ago = Math.round((day(Date.now()) - day(at)) / 864e5)
  return ago <= 0 ? 'today' : ago === 1 ? 'yesterday' : new Date(at).toLocaleDateString('en-GB', ago < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' })
}

const Glyph = ({ d, box = '0 0 24 24', className = 'size-4.75' }: { d: string; box?: string; className?: string }) => <svg className={className} viewBox={box} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>
const LENS = 'M15.5 15.5 20 20M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13z', CLOCK = 'M12 7v5l3 2M12 3a9 9 0 1 0 .1 0', ASK = 'M9.5 9a2.5 2.5 0 1 1 3.5 2.300c-.7.4-1 .9-1 1.700M12 17h.01'
const plate = 'flex-none size-9.5 rounded-[11px] grid place-items-center bg-surface text-muted'
const Plate = ({ of }: { of: Tile }) => 'number' in of
  ? <span className="[--series:var(--team-dark)] light:[--series:var(--team-light)] flex-none size-9.5 rounded-[11px] grid place-items-center text-white text-[15px] font-[750] tabular-nums bg-[linear-gradient(160deg,color-mix(in_srgb,var(--series)_92%,#fff),color-mix(in_srgb,var(--series)_66%,#000))] [text-shadow:0_1px_2px_#0006]" style={colour(of.team, of.season)}>{of.number}</span>
  : 'drawing' in of ? <span className={plate}><Drawing id={of.drawing} className="[&&]:w-7 [&&]:m-0 [&&]:aspect-square"/></span>
  : <span className={plate}>{of.icon === 'method' ? <Glyph d={ASK}/> : <Glyph d={ICONS[of.icon]} box="0 0 26 18" className="w-5 h-3.75"/>}</span>
const Key = ({ children }: { children: ReactNode }) => <kbd className="inline-grid place-items-center min-w-6.5 h-6 px-1.75 rounded-[7px] border border-dialog-line bg-surface text-muted text-[11.5px] font-[650] [font-family:inherit]">{children}</kbd>
const Heading = ({ children }: { children: ReactNode }) => <p role="presentation" className="px-3.5 pt-3.25 pb-1.75 text-quiet text-[11px] font-bold tracking-[.14em] uppercase">{children}</p>
const Typed = ({ text, typed }: { text: string; typed: string[] }) => <>{marked(text, typed).map((p, i) => p.on ? <mark key={i} className="bg-transparent text-inherit font-[760] [box-shadow:inset_0_-.42em_0_rgb(255_90_44/38%)]">{p.s}</mark> : p.s)}</>

/** Search, above any page: finds drivers, teams, circuits, races, seasons and the site's own pages with every letter typed. */
export function Search({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const [text, setText] = useState(''), [data, setData] = useState<Prepared | 'failed' | null>(null), [closing, setClosing] = useState(false)
  // the chosen result, and the chosen one of its pages once the reader went there with →
  const [on, setOn] = useState(0), [page, setPage] = useState<number | null>(null)
  const [been] = useState<Visit[]>(() => visits().filter(v => v.to !== location.pathname + location.search).slice(0, 4))
  useLayoutEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal(); input.current?.focus() }, [])
  const load = () => { setData(null); names().then(setData, () => setData('failed')) }
  useEffect(load, [])
  useEffect(() => {
    if (!closing) return
    const t = setTimeout(() => { ref.current?.close(); onClose() }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing])

  const ready = data && data !== 'failed' ? data : null, asked = wordsOf(text).length > 0
  const found = useMemo(() => ready && asked ? find(ready, text) : null, [ready, text, asked])
  const hits = found?.hits ?? [], groups = [...new Set(hits.map(h => h.group))].map(group => ({ group, hits: hits.filter(h => h.group === group) }))
  // the results in the order they are read, group after group
  const order = groups.flatMap(g => g.hits), hit = order[on] as Hit | undefined, rows = asked ? order.length : been.length
  const start = (to: string) => { setText(to); setOn(0); setPage(null); input.current?.focus(); list.current?.scrollTo(0, 0) }
  const go = (to: string) => { setClosing(true); navigate(to) }
  // a click with a key held opens a new tab and leaves search open
  const follow = (e: MouseEvent) => { if (!(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button)) setClosing(true) }
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [on])

  // the rest of the best result's word, behind what is typed
  const part = fold(text.split(/\s+/).at(-1) ?? ''), rest = part && order[0] && !found?.meant ? order[0].name.split(/[\s-]+/).find(w => fold(w).startsWith(part) && fold(w).length === w.length)?.slice(part.length).toLowerCase() ?? '' : ''
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const end = input.current?.selectionStart === text.length && input.current?.selectionEnd === text.length, step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) { e.preventDefault(); if (page != null && hit) setPage((page + step + hit.pages.length) % hit.pages.length); else if (rows) setOn((on + step + rows) % rows) }
    else if (e.key === 'ArrowRight' && end && page == null && hit) { e.preventDefault(); setPage(Math.min(1, hit.pages.length - 1)) }
    else if (e.key === 'ArrowLeft' && page != null) { e.preventDefault(); setPage(null) }
    else if (e.key === 'Tab' && !e.shiftKey && rest) { e.preventDefault(); start(text + rest) }
    else if (e.key === 'Enter') { e.preventDefault(); const to = asked ? hit?.pages[page ?? 0].to : been[on]?.to; if (to) go(to) }
  }
  const row = (i: number) => ({ id: `search-${i}`, role: 'option', 'aria-selected': i === on, tabIndex: -1, onPointerMove: () => { if (on !== i) { setOn(i); setPage(null) } }, onClick: follow,
    className: 'px-3.5 py-2 min-h-13 rounded-[14px] gap-3.25 grid grid-cols-[38px_minmax(0,1fr)_auto] items-center aria-selected:bg-pressed' })
  const lines = (name: ReactNode, sub: ReactNode) => <span className="min-w-0"><b className="block truncate text-[15.5px] font-semibold">{name}</b><small className="mt-px block truncate text-muted text-[12.8px]">{sub}</small></span>
  const result = (h: Hit, i: number) => <Link key={h.id} to={h.pages[0].to} {...row(i)}><Plate of={h.tile}/>{lines(<Typed text={h.name} typed={found!.typed}/>, <Typed text={h.sub} typed={h.tag === 'Race' ? found!.typed : []}/>)}<span className="text-quiet text-[12.5px]">{h.tag}</span></Link>
  const chips = <div className="px-3.5 pt-1 pb-2.5 gap-2 flex flex-wrap">{TRY.map(t => <button key={t} type="button" className="px-3.75 py-2.25 rounded-[99px] border border-line bg-surface text-[13.5px] font-semibold cursor-pointer transition-colors hover:bg-surface-hover" onClick={() => start(t)}>{t}</button>)}</div>
  let n = 0

  return <dialog ref={ref} aria-label="Search" data-closing={closing ? '' : undefined} onCancel={e => { e.preventDefault(); setClosing(true) }} onClick={e => { if (e.target === ref.current) setClosing(true) }}
    className="[&&]:p-0 [&&]:mt-[min(92px,8vh)] [&&]:mb-0 [&&]:w-[min(940px,calc(100%_-_24px))] [&&]:max-w-none max-h-none overflow-hidden [&&]:rounded-[28px] [box-shadow:0_60px_120px_-20px_rgb(0_0_0/.6)] open:animate-[info-in_.22s_cubic-bezier(.2,.9,.25,1.05)] backdrop:[backdrop-filter:blur(8px)] open:backdrop:animate-[info-fade_.2s_ease-out] [&&]:data-closing:animate-[info-out_.16s_ease-in_forwards] [&&]:data-closing:backdrop:animate-[info-fade_.16s_ease-in_reverse_forwards] motion-reduce:open:[animation-duration:.01ms] motion-reduce:backdrop:[animation-duration:.01ms] motion-reduce:data-closing:[animation-duration:.01ms]
      [&&]:upto-700:m-0 [&&]:upto-700:w-full [&&]:upto-700:h-dvh [&&]:upto-700:rounded-none [&&]:upto-700:border-0">
    <div className="h-full flex flex-col">
    <label className="px-6.5 h-19.5 gap-4 flex-none flex items-center border-b border-line cursor-text upto-700:px-4.5 upto-700:h-17.5 upto-700:gap-3.5"><Glyph d={LENS} className="flex-none size-5.75 text-muted"/>
      <span className="relative flex-1 min-w-0 overflow-hidden text-[27px] font-[350] tracking-[-.02em] upto-700:text-[21px]">
        {rest && <span aria-hidden="true" className="absolute inset-0 whitespace-pre text-quiet pointer-events-none"><span className="invisible">{text}</span>{rest}</span>}
        <input ref={input} className="relative block w-full bg-transparent border-0 p-0 [font:inherit] tracking-[inherit] text-ink caret-[#ff5a2c] [outline:none] placeholder:text-quiet" type="text" enterKeyHint="go" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="Driver, team, circuit, race, year…"
          role="combobox" aria-label="Search" aria-expanded={rows > 0} aria-controls="search-list" aria-autocomplete="list" aria-activedescendant={rows ? `search-${on}` : undefined}
          value={text} onChange={e => { setText(e.target.value); setOn(0); setPage(null); list.current?.scrollTo(0, 0) }} onKeyDown={key}/></span>
      <button type="button" aria-label="Close search" className="flex-none cursor-pointer" onClick={() => setClosing(true)}><span className="upto-700:hidden"><Key>esc</Key></span><span className="hidden upto-700:inline text-muted text-[15px]">Close</span></button></label>
    {asked && found && !found.meant && hits.length ? <div className="min-h-0 grid grid-cols-[minmax(0,1fr)_372px] h-[min(560px,calc(100dvh_-_250px))] upto-900:grid-cols-[minmax(0,1fr)_300px] upto-700:block upto-700:h-auto upto-700:flex-1 upto-700:overflow-y-auto">
        <div ref={list} id="search-list" role="listbox" aria-label="Results" className="px-3 pt-2.5 pb-3.5 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--line)_transparent] upto-700:px-1.5 upto-700:overflow-visible">
          {groups.map(g => <div key={g.group} role="group" aria-label={g.group}><Heading>{g.group}</Heading>{g.hits.map(h => result(h, n++))}</div>)}</div>
        {hit && <Preview key={hit.id} hit={hit} page={page ?? 0} follow={follow} choose={setPage}/>}</div>
      : <div ref={list} className="px-3.5 pt-3 pb-4.5 min-h-0 overflow-y-auto max-h-[calc(100dvh_-_230px)] [scrollbar-width:thin] upto-700:flex-1 upto-700:max-h-none upto-700:px-1.5">
          {data === 'failed' ? <p className="px-3.5 py-4 text-muted text-[14.5px]" role="alert">The names could not be loaded. <button type="button" className="text-ink font-semibold underline underline-offset-3 cursor-pointer" onClick={load}>Try again</button></p>
            : asked && !found ? <p className="px-3.5 py-4 text-muted text-[14.5px]" role="status">Loading the names…</p>
            : asked ? <><div id="search-list" role="listbox" aria-label="Results">{hits.length > 0 && <Heading>Did you mean</Heading>}{groups.flatMap(g => g.hits).map(h => result(h, n++))}</div>
                <div className="px-3.5 py-2 min-h-13 gap-3.25 grid grid-cols-[38px_minmax(0,1fr)] items-center" role="status"><span className={plate}><Glyph d={ASK}/></span><span><b className="block text-[15.5px] font-semibold [overflow-wrap:anywhere]">Nothing matches “{text.trim()}”</b>
                  <small className="block text-muted text-[12.8px]">Search finds drivers, teams, circuits, races, seasons, analysis pages and cards.</small></span></div>{!hits.length && <><Heading>Try</Heading>{chips}</>}</>
            : <>{been.length > 0 && <div id="search-list" role="listbox" aria-label="Where you were"><Heading>Where you were</Heading>{been.map((v, i) => <Link key={v.to} to={v.to} {...row(i)}><span className={plate}><Glyph d={CLOCK}/></span>{lines(v.title, kindOf(v.to))}<span className="text-quiet text-[12.5px]">{when(v.at)}</span></Link>)}</div>}
                <Heading>Try</Heading>{chips}</>}</div>}
    <p className="px-6.5 py-3.25 gap-5 flex-none flex items-center border-t border-line text-muted text-[12.5px] [&>span]:flex [&>span]:items-center [&>span]:gap-1.75 upto-700:hidden" aria-hidden="true"><span><Key>↑</Key><Key>↓</Key>choose</span><span><Key>→</Key>its pages</span><span><Key>↵</Key>open</span><span className="ml-auto">Open from any page with <Key>/</Key></span></p></div>
  </dialog>
}

/** What the chosen result is, and its pages. */
function Preview({ hit, page, follow, choose }: { hit: Hit; page: number; follow: (e: MouseEvent) => void; choose: (i: number) => void }) {
  const drawn = 'drawing' in hit.tile ? hit.tile.drawing : null
  return <div className="px-6.5 py-6 border-l border-line bg-surface-2 overflow-y-auto [scrollbar-width:thin] upto-900:px-5 upto-700:hidden animate-[info-fade_.16s_ease-out]">
    {drawn ? <Drawing id={drawn} className="[&&]:h-40 [&&]:aspect-auto [&&]:m-0"/> : <Plate of={hit.tile}/>}
    <h2 className="mt-3.5 [&&]:text-[27px] [&&]:font-[720] leading-[1.1] [text-wrap:balance]">{hit.about.title}</h2><p className="mt-1.5 text-muted text-[14px] leading-[1.4]">{hit.about.text}</p>
    {hit.about.figures && <div className="mt-4.5 gap-3 grid grid-cols-3">{hit.about.figures.map(([v, label]) => <span key={label}><b className="block text-[32px] font-[250] tracking-[-.04em] leading-[1.1] tabular-nums">{v}</b><small className="text-muted text-[12.5px]">{label}</small></span>)}</div>}
    <div className="-mx-3 mt-4 gap-0.5 grid">{hit.pages.map((p, i) => <Link key={p.to} to={p.to} tabIndex={-1} data-on={i === page ? '' : undefined} onClick={follow} onPointerMove={() => { if (i !== page) choose(i) }}
      className="px-3 py-2.5 rounded-[11px] flex items-center justify-between gap-3 text-[14.5px] font-semibold data-on:bg-(image:--tab-ink) data-on:text-tab-ink-text">{p.label}<i className="not-italic font-medium opacity-55" aria-hidden="true">{i === page ? '↵' : '→'}</i></Link>)}</div>
  </div>
}
