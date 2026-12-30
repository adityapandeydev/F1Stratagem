import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'
import type { SeasonRaces } from '../api/types/season-races'
import { useTheme } from '../components/ThemeSwitch'
import { useLeave } from '../motion/leave'
import { shortName, useCachedJson } from '../seasons/shared'
import { Drawing } from './Drawings'
import type { Group, Place, Stay, Tab, TabId } from './places'

/** The light behind a tab's picture. */
const GLOW: Record<TabId, string> = { weekend: '#ff5a2c', season: '#27a68c', analysis: '#ef8a10', ratings: '#1673e6', history: '#ffc648', community: '#7c5cff' }
const ahead = (load: () => Promise<unknown>) => { load().catch(() => {}) }

/** The season or race that the analysis keeps. */
export function StayLine({ stay }: { stay: Stay }) {
  const races = useCachedJson<SeasonRaces>(`/api/v1/seasons/${stay.year}/races`)
  const race = stay.round && races.status === 'ok' ? races.data.races.find(r => r.event.round === stay.round) : undefined
  return <span className="gap-2.25 flex items-center whitespace-nowrap"><i aria-hidden="true" className="w-4 h-0.75 rounded-sm bg-[#ef8a10]"/>
    <span>You stay on <b className="font-[620] text-ink">{race ? `${shortName(race.event.name)} ${stay.year}` : stay.year}</b></span></span>
}

/** A page in the menu: its drawing, its name and what it holds. */
export function PlaceLink({ place: p, here, lit, idle = '', look, onClick }: { place: Place; here: boolean; lit?: boolean; idle?: string; look?: () => void; onClick: () => void }) {
  return <Link to={p.to} onClick={onClick} aria-current={here ? 'page' : undefined} onPointerEnter={look} onFocus={() => { look?.(); ahead(p.load) }}
    className={`group/place px-2.5 py-1.75 gap-3.5 rounded-2xl flex items-center min-w-0 transition-[background-color,box-shadow] duration-150 [-webkit-tap-highlight-color:transparent] focus-visible:outline-offset-[-2px] ${lit ? `bg-pressed shadow-[inset_0_0_0_1px_var(--line)] ${idle}` : ''}`}>
    <span className="w-17 h-11.5 rounded-xl border border-line flex-none overflow-hidden bg-(--nav-well)"><Drawing id={p.drawing} className="block size-full transition-transform duration-300 ease-out group-hover/place:scale-106 motion-reduce:transition-none"/></span>
    <span className="min-w-0"><b className="block text-[15px] font-[630] text-ink whitespace-nowrap">{p.label}{here && <i aria-hidden="true" className="ml-2 inline-block size-1.5 rounded-full bg-(--sig-ember) align-[2px]"/>}</b>
      <span className="block mt-px text-[12.5px] leading-[1.35] text-muted">{p.line}</span></span>
  </Link>
}

/** The picture of a page; the one before stays under it until the new one is in. */
function Picture({ src, credit }: { src: string; credit?: string }) {
  const [shown, setShown] = useState<string[]>([])
  if (shown[shown.length - 1] !== src) setShown([...shown.filter(s => s !== src).slice(-1), src])
  return <div className="relative flex-1 min-h-52 rounded-2xl border border-line overflow-hidden bg-(--nav-well)" aria-hidden="true">
    {shown.map(s => <img key={s} src={s} alt="" decoding="async" onLoad={e => { e.currentTarget.dataset.in = '' }} className="absolute inset-0 size-full object-cover object-left-top opacity-0 transition-opacity duration-220 data-in:opacity-100 motion-reduce:transition-none"/>)}
    {credit && <span className="absolute right-2.5 bottom-2 px-1.5 rounded bg-[rgb(0_0_0/.5)] text-[10px] text-white">{credit}</span>}
  </div>
}

export const MENU_ID = 'site-menu'
/** What a tab holds, under the tab bar. Going from tab to tab the panel stays: it moves and resizes, and its content changes. */
export function Menu({ tab, groups, at, stay, from, bar, close }: { tab: Tab; groups: Group[]; at: string | null; stay: Stay | null; from: number; bar: RefObject<HTMLElement | null>; close: () => void }) {
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), theme = useTheme()
  useLeave(box, 'menu')
  const all = groups.flatMap(g => g.places), start = all.find(p => p.id === at) ?? all[0]
  const [look, setLook] = useState<{ tab: TabId; place: Place }>({ tab: tab.id, place: start })
  const place = look.tab === tab.id ? all.find(p => p.id === look.place.id) ?? start : start
  const [size, setSize] = useState<CSSProperties>()
  useLayoutEffect(() => {
    const head = bar.current!.closest<HTMLElement>('.masthead')!, link = bar.current!.querySelector<HTMLElement>(`[data-tab="${tab.id}"]`)!
    const set = () => {
      const whole = head.clientWidth, h = head.getBoundingClientRect(), t = link.getBoundingClientRect(), w = groups.length > 2 ? whole : Math.min(whole, 1010)
      const top = head.offsetTop + head.offsetHeight + 10
      inner.current!.style.width = `${w - 2}px`
      setSize({ left: Math.max(0, Math.min(whole - w, t.left + t.width / 2 - h.left - w / 2)), width: w, height: Math.min(inner.current!.offsetHeight + 2, innerHeight - top - 10) })
    }
    set()
    const watch = new ResizeObserver(set)
    watch.observe(head); watch.observe(inner.current!)
    addEventListener('resize', set)
    return () => { watch.disconnect(); removeEventListener('resize', set) }
  }, [tab.id, groups.length, bar])

  function move(e: KeyboardEvent) {
    const lists = [...inner.current!.querySelectorAll<HTMLElement>('[data-group]')].map(g => [...g.querySelectorAll<HTMLElement>('a')])
    const col = lists.findIndex(l => l.includes(document.activeElement as HTMLElement)), row = lists[col]?.indexOf(document.activeElement as HTMLElement) ?? -1
    if (col < 0) return
    const flat = lists.flat(), i = flat.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? flat[(i + 1) % flat.length] : e.key === 'ArrowUp' ? flat[(i + flat.length - 1) % flat.length]
      : e.key === 'Home' ? flat[0] : e.key === 'End' ? flat[flat.length - 1]
      : e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? (l => l[Math.min(row, l.length - 1)])(lists[(col + (e.key === 'ArrowRight' ? 1 : lists.length - 1)) % lists.length]) : null
    if (to) { e.preventDefault(); to.focus({ preventScroll: true }) }
  }
  const wide = groups.length > 2
  // the first page is marked because its picture is shown; without a picture nothing is, until one is pointed at
  const idle = look.tab === tab.id && look.place !== start || place.id === at ? '' : wide ? 'upto-1180:bg-transparent upto-1180:shadow-none' : 'upto-900:bg-transparent upto-900:shadow-none'
  return <div ref={box} id={MENU_ID} role="group" aria-label={tab.label} onKeyDown={move} style={size}
    // the space above it belongs to it: the pointer reaches it from its tab without leaving
    className="absolute top-[calc(100%_+_10px)] z-1 animate-[nav-in_.2s_cubic-bezier(.2,.8,.2,1)] before:absolute before:inset-x-0 before:-top-6 before:h-6 [&[style]]:transition-[left,width,height] duration-260 ease-[cubic-bezier(.3,.85,.3,1)] motion-reduce:transition-none motion-reduce:animate-none">
    <div className="size-full overflow-x-hidden overflow-y-auto [scrollbar-width:none] [overscroll-behavior:contain] rounded-[28px] border border-dialog-line bg-(image:--nav-panel) shadow-(--nav-shadow)">
      <div ref={inner} key={tab.id} style={{ '--from': `${from * 26}px` } as CSSProperties} className="animate-[nav-content_.24s_ease-out] motion-reduce:animate-none">
        <div className="px-7 py-4 gap-4 flex items-center justify-between border-b border-line text-[14px] text-muted"><span>{tab.say}</span>{stay && <StayLine stay={stay}/>}</div>
        <div className={`grid ${wide ? 'grid-cols-[repeat(3,minmax(0,1fr))_clamp(300px,26vw,400px)] upto-1180:grid-cols-3' : 'grid-cols-[repeat(2,minmax(0,1fr))_360px] upto-900:grid-cols-2'}`}>
          <Columns groups={groups} place={place} at={at} idle={idle} look={p => setLook({ tab: tab.id, place: p })} close={close}/>
          <div className={`p-5 flex flex-col border-l border-line ${wide ? 'upto-1180:hidden' : 'upto-900:hidden'}`} style={{ background: `radial-gradient(420px 300px at 100% 0, ${GLOW[tab.id]}26, transparent)` }}>
            <Picture src={`/menu/${tab.id}-${place.id}-${theme}.webp`} credit={place.credit}/>
            <p className="mt-4 text-[22px] font-[660] tracking-[-.02em]">{place.label}</p>
            <p className="mt-1 min-h-10.5 text-[13.5px] leading-[1.5] text-muted">{place.say}</p>
          </div>
        </div>
      </div>
    </div>
  </div>
}

const Columns = ({ groups, place, at, idle, look, close }: { groups: Group[]; place: Place; at: string | null; idle: string; look: (p: Place) => void; close: () => void }): ReactNode => groups.map(g => <div key={g.label} data-group role="group" aria-label={g.label} className="px-3 pt-5 pb-5 first:pl-5">
  <p className="px-2.5 pb-2 eyebrow" aria-hidden="true">{g.label}</p>
  {g.places.map(p => <PlaceLink key={p.id} place={p} here={p.id === at} lit={p === place} idle={idle} look={() => look(p)} onClick={close}/>)}
</div>)
