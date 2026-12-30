import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useApi } from '../../api/useApi'
import type { StrikeRate } from '../../api/types/strike-rate'
import { Segments } from '../../championship/Segments'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Empty, ErrorState } from '../../ui/States'
import { SearchPicker, type SearchChoice } from '../SwapPicker'
import { Climb } from './Climb'
import { Field } from './Field'
import { Ways } from './Ways'
import { COUNTS, ORDER, picks, years, type Count } from './figures'

/* History → Compare → Strike rate: careers of any length next to each other, by the same race of each and by the share of their starts.
   Every figure comes from the API; the page reads a career at the race its line stands on. */

const DEFAULT = ['michael_schumacher', 'hamilton', 'max_verstappen', 'senna'], MOST = 4
const label = 'text-muted text-[11px] font-bold tracking-[.14em] uppercase'

export function StrikeRateView() {
  const [search, setSearch] = useSearchParams()
  const count = ORDER.find(c => c === search.get('count')) ?? 'wins'
  const asked = [...new Set((search.get('drivers') ?? '').split(',').filter(i => /^[\w-]+$/.test(i)))].slice(0, MOST), ids = asked.length ? asked : DEFAULT, key = ids.join()
  const field = useApi(signal => api.strikeRate(count, signal), [count])
  // a driver nobody knows is left out
  const paths = useApi(signal => Promise.all(ids.map(i => api.strikeCareer(i, signal).catch(e => { if (e?.status === 404) return null; throw e }))).then(all => all.filter(p => p != null)), [key])
  const set = useCallback((changes: Record<string, string | undefined>) => setSearch(q => {
    const next = new URLSearchParams(q)
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k)
    return next
  }, { replace: true, preventScrollReset: true }), [setSearch])
  const put = useCallback((id: string) => { const now = key.split(','); set({ drivers: (now.includes(id) ? now.filter(x => x !== id) : [...now.slice(0, MOST - 1), id]).join() }) }, [key, set])

  if (field.status === 'loading' || paths.status === 'loading') return <Frames of="strike-rate"/>
  if (field.status === 'error' || paths.status === 'error') {
    const error = field.status === 'error' ? field.error : paths.status === 'error' ? paths.error : null
    return error?.status === 404 ? <Card className="champ-full"><Empty>The careers are not counted yet.</Empty></Card> : <ErrorState message="The careers could not be loaded." retry={() => location.reload()}/>
  }
  const all = picks(paths.data), shown = paths.data.map(p => p.person.id)
  const choices: SearchChoice[] = field.data.drivers.filter(s => !shown.includes(s.person.id)).map(s => ({ id: s.person.id, label: s.person.name, detail: years(s), last: s.last, current: s.person.racing }))
  return <div className={`gap-(--section-gap) grid grid-cols-[minmax(0,1fr)] mt-6 transition-opacity duration-200 ${field.stale || paths.stale ? 'opacity-60' : ''}`}>
    <Card share={false}>
      <div className="flex flex-wrap items-end justify-between gap-x-7 gap-y-4.5">
        <div className="grid gap-2"><span className={label}>Compare up to four drivers</span>
          <div className="flex flex-wrap items-center gap-2">
            {all.map(p => <span key={p.d.person.id} style={p.style} className="tint inline-flex items-center gap-2 rounded-[99px] border border-line bg-surface py-2 pl-3.5 pr-2 text-[14px] font-[650]">
              <i className="size-2.5 rounded-full bg-(--series)"/>{p.d.person.name}<small className="text-muted text-[12.5px] font-medium">{years(p.d)}</small>
              {all.length > 1 ? <button type="button" aria-label={`Remove ${p.d.person.name}`} className="grid size-5.5 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-hover hover:text-ink" onClick={() => set({ drivers: shown.filter(x => x !== p.d.person.id).join() })}>×</button> : <i className="w-1.5"/>}
            </span>)}
            {all.length < MOST && <SearchPicker label="Add a driver" caption="+ Add a driver" choices={choices} currentLabel="Racing now" onChange={id => set({ drivers: [...shown, id].join() })}/>}
          </div>
        </div>
        <div className="grid justify-items-start gap-2"><span className={label}>Count</span>
          <Segments label="Count" options={ORDER.map(c => COUNTS[c].label)} value={COUNTS[count].label} change={v => set({ count: ORDER.find(c => COUNTS[c].label === v && c !== 'wins') })}/></div>
      </div>
    </Card>
    {all.length ? <Pulled all={all} d={field.data} count={field.data.count as Count} race={Number(search.get('race'))} settle={n => set({ race: String(n) })}/> : <Card><Empty>Pick a driver to see their career.</Empty></Card>}
    <Field d={field.data} count={field.data.count as Count} picked={shown.join()} put={put}/>
  </div>
}

/** The two cards that follow the line. Until it is pulled it stands as far as three of the careers got (all of them, when there are fewer). */
function Pulled({ all, d, count, race, settle }: { all: ReturnType<typeof picks>; d: StrikeRate; count: Count; race: number; settle: (n: number) => void }) {
  const lengths = all.map(p => p.d.starts).sort((a, b) => b - a)
  const longest = Math.max(...d.drivers.map(s => s.starts)), to = Math.min(longest, Math.max(10, Math.ceil(lengths[0] * 1.112)))
  const [held, hold] = useState<number | null>(null)
  const n = Math.min(to, Math.max(1, held ?? (Number.isInteger(race) && race > 0 ? race : lengths[Math.min(2, lengths.length - 1)])))
  return <>
    <Climb all={all} d={d} count={count} n={n} to={to} move={hold} settle={r => { hold(null); settle(r) }}/>
    <Ways all={all} count={count} n={n}/>
  </>
}
