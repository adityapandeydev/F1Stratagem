import { useState, type ReactNode } from 'react'
import type { SearchIndex } from '../api/types/search-index'
import { useAccount } from '../account/account'
import { colour } from '../championship/standings'
import { best, wordsOf } from '../search/words'
import { useCachedJson } from '../seasons/shared'
import { teamCode } from '../theme/teamCodes'
import { teamDisplayName } from '../theme/teamColours'
import { Loading } from '../ui/States'
import { code } from '../analysis/picked'
import { choose, useGarage, useNotSaved, type Picked, type Side } from './garage'
import { tones } from './tones'

type Choice = { pick: Picked; label: string; note: string; words: string[]; starts: number; now: boolean }
const years = (a: number, b: number) => a === b ? String(a) : `${a} to ${b}`
/** At most this many of all since 1950; more letters narrow them down. */
const FOUND = 12

function choices(d: SearchIndex, side: Side): Choice[] {
  const list = side === 'driver'
    ? d.drivers.map(x => { const now = x.last_season === d.season, name = x.family || x.name
      return { pick: { id: x.id, name, code: x.code ?? code(name), team: x.team?.name ?? '', season: x.last_season }, label: now ? name : x.name, note: now ? x.number ?? '' : years(x.first_season, x.last_season), words: wordsOf(`${x.name} ${x.code ?? ''}`), starts: x.starts, now } })
    : d.teams.map(x => { const now = x.last_season === d.season, name = teamDisplayName(x.name, x.last_season)
      return { pick: { id: x.id, name, code: teamCode(name), team: x.name, season: x.last_season }, label: name, note: now ? '' : years(x.first_season, x.last_season), words: wordsOf(`${name} ${x.name}`), starts: x.starts, now } })
  return list.sort((a, b) => a.pick.name.localeCompare(b.pick.name))
}

function Choose({ side, list, titled }: { side: Side; list: Choice[]; titled?: boolean }) {
  const garage = useGarage(), on = garage[side], [text, setText] = useState('')
  const typed = wordsOf(text)
  const found = typed.length ? list.filter(c => typed.every(t => best(t, c.words))).sort((a, b) => b.starts - a.starts) : list.filter(c => c.now || c.pick.id === on?.id)
  const shown = typed.length ? found.slice(0, FOUND) : found
  return <section className="mb-5">
    <div className="mb-2.5 gap-3 flex items-center justify-between">{!titled && <p className="eyebrow">{side === 'driver' ? 'My driver' : 'My team'}</p>}
      <input type="search" value={text} onChange={e => setText(e.target.value)} placeholder={side === 'driver' ? 'Any driver since 1950' : 'Any team since 1950'} aria-label={side === 'driver' ? 'Any driver since 1950' : 'Any team since 1950'}
        className={`${titled ? 'w-full h-9' : 'w-58 h-8'} px-3.5 min-w-0 rounded-pill border border-line bg-canvas text-ink text-[12.5px] [outline:none] placeholder:text-quiet focus-visible:border-[color-mix(in_oklab,var(--text)_40%,var(--line))] upto-700:text-[16px]`}/></div>
    <ol className={`gap-1.75 grid [&&]:list-none ${typed.length ? 'grid-cols-2 upto-560:grid-cols-1' : 'grid-cols-3 upto-560:grid-cols-2'}`}>{shown.map(c => { const chosen = c.pick.id === on?.id
      return <li key={c.pick.id}><button type="button" aria-pressed={chosen} style={colour(c.pick.team, c.pick.season)} onClick={() => { choose({ [side]: chosen ? null : c.pick }); setText('') }}
        className="[--series:var(--team-dark)] light:[--series:var(--team-light)] pl-2.25 pr-2.75 min-h-9 w-full rounded-[11px] border border-line bg-surface-2 gap-2.25 flex items-center text-left cursor-pointer transition-[background-color,border-color] hover:bg-surface-hover
          aria-pressed:border-(--series) aria-pressed:bg-[linear-gradient(100deg,color-mix(in_srgb,var(--series)_58%,transparent),color-mix(in_srgb,var(--series)_20%,transparent))]">
        <i className="flex-none w-1 h-4.5 rounded-[3px] bg-(--series)" aria-hidden="true"/><b className={`min-w-0 truncate text-[13.5px] ${chosen ? 'font-[740]' : 'font-[620]'}`}>{typed.length ? c.label : c.pick.name}</b>
        <span className={`ml-auto flex-none text-[12px] font-[650] tabular-nums ${chosen ? 'text-ink' : 'text-quiet'}`}>{typed.length || c.now ? c.note : ''}</span></button></li> })}</ol>
    {typed.length > 0 && !shown.length && <p className="text-muted text-[13px]" role="status">Nobody by that name has raced since 1950.</p>}
    {found.length > shown.length && <p className="mt-2 text-muted text-[12.5px]" role="status">And {found.length - shown.length} more: type further letters.</p>}
  </section>
}

/** The choice of a driver and a team, and the switch of the marks. `only`: one of the two, from its own Change button. */
export function Picker({ only, foot }: { only?: Side; foot?: ReactNode }) {
  const index = useCachedJson<SearchIndex>('/api/v1/search/index'), { driver, team, mark } = useGarage(), account = useAccount(), notSaved = useNotSaved()
  if (index.status === 'loading') return <Loading/>
  if (index.status === 'error') return <p className="py-4 text-muted text-[13.5px]" role="alert">The names could not be loaded. Open this again in a moment.</p>
  return <div>
    {only !== 'team' && <Choose side="driver" titled={!!only} list={choices(index.data, 'driver')}/>}
    {only !== 'driver' && <Choose side="team" titled={!!only} list={choices(index.data, 'team')}/>}
    <div className="pt-3.5 gap-4 border-t border-line flex items-center justify-between">
      <span className="text-[13.5px] font-[620]">Mark them on every page
        <small className="mt-0.5 block text-muted text-[12px] font-normal leading-[1.4]" role={notSaved ? 'alert' : undefined}>{notSaved ? 'This change did not reach your account: it is kept in this browser.'
          : account.status === 'in' ? 'Kept with your account, on every device.' : 'Kept in this browser. Sign in to have them on your other devices.'}</small></span>
      <button type="button" role="switch" aria-checked={mark} aria-label="Mark them on every page" disabled={!driver && !team} onClick={() => choose({ mark: !mark })}
        style={{ ...tones('a', driver ?? team), ...tones('b', team ?? driver) }}
        className="group relative flex-none w-11 h-6.5 rounded-pill bg-pressed border border-line cursor-pointer disabled:opacity-45 disabled:cursor-default [--a:var(--ad)] [--b:var(--bd)] light:[--a:var(--al)] light:[--b:var(--bl)] aria-checked:border-transparent aria-checked:bg-[linear-gradient(90deg,var(--a),var(--b))]">
        <i className="absolute left-[3px] top-1/2 size-4.5 -translate-y-1/2 rounded-circle bg-white shadow-[0_1px_4px_rgb(0_0_0/.35)] transition-[translate] duration-180 group-aria-checked:translate-x-5 motion-reduce:transition-none"/></button>
    </div>
    {foot}
  </div>
}
