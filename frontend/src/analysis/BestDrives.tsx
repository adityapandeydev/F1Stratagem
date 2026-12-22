import { Frames } from '../ui/Frames'
import { type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState } from '../ui/States'
import { Method, type Note } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { bestDrives } from '../methods/ratings'
import { catName, CATS, highest, place, said, two, whole } from '../ratings/RatingsViews'
import type { RatingDrive, RatingDriveSeason, RatingRule, RatingsDrives } from '../api/types/ratings-drives'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { surname } from './picked'

/* The best drives of every season: the race ratings of the Ratings page, ranked. Every figure comes from the API. */

const SHORT: Record<string, string> = { qualifying: 'Quali', race_pace: 'Pace', racecraft: 'Craft', consistency: 'Steady', result: 'Result', mistakes: 'Mistakes' }
const LEFT_OUT: Note = ['The Italian Grand Prix of 2018', 'It has no lap data, so its drives are not rated.']
const score = (d: RatingDrive, k: string) => d.categories.find(c => c.key === k)
const gp = (d: RatingDrive) => `${place(d.race.name)} GP`
const from = (d: RatingDrive) => d.facts.grid ? `P${d.facts.grid}` : 'the pit lane'
const times = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

/** What happened, in one line: the place, then what stood out. */
function line(d: RatingDrive) {
  const f = d.facts
  return [f.finish === 1 ? (f.grid === 1 ? 'Won from pole' : `Won from ${from(d)}`) : `P${f.finish} from ${from(d)}`,
    f.pace_pct != null && f.pace_pct >= .25 && `${f.pace_pct.toFixed(1)} % a lap quicker than the car`,
    f.passes >= 3 && f.passes - f.passes_likely > 1 && `${times(f.passes, 'pass', 'passes')} where ${f.passes_likely.toFixed(1)} were likely`,
    f.lost_likely - f.lost > 1 && `${times(f.pressed_laps, 'lap', 'laps')} with a car right behind`].filter(Boolean).join(', ')
}

/** Analysis → Drivers → Best drives. */
export function BestDrivesView() {
  const [search, setSearch] = useSearchParams()
  const state = useApi(signal => getJson<RatingsDrives>('/api/v1/ratings/drives', signal), [])
  if (state.status === 'loading') return <Frames of="best-drives"/>
  if (state.status === 'error') return <ErrorState message="The drives could not be loaded." retry={() => location.reload()}/>
  const all = state.data.seasons.filter(s => s.drives.length > 0)
  if (!all.length) return <Card className="champ-full"><Empty>No season is rated yet.</Empty></Card>
  const season = all.find(s => s.season === Number(search.get('season'))) ?? all[0]
  const n = Math.min(season.drives.length, Math.max(1, Number(search.get('drive')) || 1))
  const pick = (y: number, drive = 1) => setSearch(q => { const next = new URLSearchParams(q); next.set('season', String(y)); if (drive > 1) next.set('drive', String(drive)); else next.delete('drive'); return next }, { replace: true, preventScrollReset: true })
  return <div className="gap-(--section-gap) grid grid-cols-[minmax(0,1fr)] mt-7">
    <Every seasons={all} open={season.season} pick={pick} rules={state.data.rules}/>
    <Season s={season} years={all.map(s => s.season)} at={n - 1} pick={pick} rules={state.data.rules}/>
  </div>
}

/** A score against the neutral one of its category, in the site's matrix colours. */
function Tile({ d, k, rule, best }: { d: RatingDrive; k: string; rule?: RatingRule; best: boolean }) {
  const c = score(d, k), v = c?.score, t = v == null ? 0 : (v - (rule?.neutral ?? 87)) / 30
  return <span {...tip(c && { who: catName(k), big: c.score == null ? undefined : whole(c.score), say: said(c) })} className={`grid place-items-center h-9.5 rounded-lg text-[13px] font-semibold tabular-nums upto-700:h-7.5 upto-700:text-[11.5px] ${v == null ? 'text-muted bg-[repeating-linear-gradient(135deg,var(--line)_0_3px,transparent_3px_6px)]' : 'bg-[color-mix(in_srgb,var(--tone)_var(--h),var(--surface-2))]'} ${best ? '[box-shadow:inset_0_0_0_2px_color-mix(in_srgb,var(--fastest)_70%,transparent)]' : ''}`}
    style={{ '--tone': t < 0 ? 'var(--worse)' : 'var(--better)', '--h': `${Math.round(8 + Math.min(1, Math.abs(t)) * 46)}%` } as CSSProperties}>{v == null ? '' : whole(v)}</span>
}

const grid = 'grid grid-cols-[52px_minmax(0,1fr)_repeat(6,58px)_74px_150px] gap-1 items-center px-3.5 upto-1100:grid-cols-[48px_minmax(0,1fr)_repeat(6,44px)_60px_120px] upto-960:grid-cols-[44px_minmax(0,1fr)_auto]'
const sign = 'size-2.5 rounded-[3px]'

/** One row per season: its best drive, the scores and how close the second was. */
function Every({ seasons, open, pick, rules }: { seasons: RatingDriveSeason[]; open: number; pick: (y: number) => void; rules: RatingRule[] }) {
  const most = Object.fromEntries(CATS.map(([k]) => [k, highest(seasons.map(s => score(s.drives[0], k)?.score))]))
  const best = seasons.reduce((a, b) => b.drives[0].overall > a.drives[0].overall ? b : a), top = best.drives[0]
  const notes: (Note | false)[] = [
    seasons.some(s => s.running) && ['The season so far', 'A later race can still bring a better drive.'],
    seasons.some(s => s.season === 2018) && LEFT_OUT,
    ['Only finishers', 'A driver who retired is not in this list, however good the drive was until then.'],
    ['Clever, not quick', 'A win by tactics, such as keeping a rival close behind on purpose, cannot be seen in the lap times. Luck with a safety car is not taken out either.'],
    ...seasons.flatMap(s => s.drives[0].categories.filter(c => c.basis !== 'measured' && c.score != null).map((c): Note => [`${s.drives[0].driver.name}, ${gp(s.drives[0])} ${s.season}: ${catName(c.key).toLowerCase()} ${whole(c.score)}`, `${cap(said(c))}. It counts as ${c.review?.reason === 'own_mistake' ? 'a mistake of the driver' : 'the average drive'}.`])),
  ]
  return <Card eyebrow={`Every season since ${seasons[seasons.length - 1].season}`} title={`${top.driver.name} at the ${best.season} ${gp(top)} is the best drive of them all`} table={sheet(seasons, { Season: s => s.season, 'Grand Prix': s => gp(s.drives[0]), Driver: s => s.drives[0].driver.name, Team: s => teamDisplayName(s.drives[0].team.name, s.season), ...Object.fromEntries(CATS.map(([k, name]) => [name, (s: RatingDriveSeason) => score(s.drives[0], k)?.score])), Rating: s => s.drives[0].overall, 'Clearly the best': s => s.clear })}
    actions={<p className="gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">
      <span className="gap-1.75 inline-flex items-center"><i className={`${sign} bg-[color-mix(in_srgb,var(--better)_55%,transparent)]`}/>above the average drive</span>
      <span className="gap-1.75 inline-flex items-center"><i className={`${sign} bg-[color-mix(in_srgb,var(--worse)_55%,transparent)]`}/>below</span>
      <span className="gap-1.75 inline-flex items-center"><i className={`${sign} [box-shadow:inset_0_0_0_2px_var(--fastest)]`}/>best</span>
      <span className="gap-1.75 inline-flex items-center"><i className={`${sign} bg-[repeating-linear-gradient(135deg,var(--line)_0_3px,transparent_3px_6px)]`}/>not measured</span></p>}>
    <div className="gap-1 grid">
      <div className={`${grid} text-muted text-[11.5px] upto-960:hidden`}><span/><span/>{CATS.map(([k, name, short]) => <span key={k} className="text-center whitespace-nowrap"><span className="upto-1280:hidden">{k === 'consistency' ? short : name}</span><span className="hidden upto-1280:inline">{SHORT[k]}</span></span>)}<span className="text-right">Rating</span><span className="text-right">Next best</span></div>
      {seasons.map(s => { const d = s.drives[0], next = s.drives[1]
        return <button type="button" key={s.season} aria-pressed={s.season === open} onClick={() => pick(s.season)} style={colour(d.team.name, s.season)}
          className={`tint ${grid} min-h-15.5 py-1.5 rounded-[14px] border border-transparent bg-surface text-left text-ink cursor-pointer hover:bg-surface-hover aria-pressed:border-[color-mix(in_srgb,var(--series)_60%,transparent)] aria-pressed:bg-[color-mix(in_srgb,var(--series)_9%,var(--surface))]`}>
          <span className="text-muted text-[15px] font-[650]">{s.season}</span>
          <span className="grid grid-cols-[4px_minmax(0,1fr)] gap-x-3 items-center"><i className="row-span-2 w-1 h-9 rounded-[3px] bg-(color:--series)"/>
            <b className="text-[15px] font-[650] upto-960:text-[14px]">{d.driver.name}<small className="ml-2 text-muted text-[13px] font-medium upto-700:block upto-700:ml-0">{gp(d)}{d.facts.wet && ' · wet'}{s.running && ' · so far'}</small></b>
            <small className="text-muted text-[12.5px] leading-[1.4] upto-960:col-span-2 upto-960:mt-1">{line(d)}</small></span>
          <span className="contents upto-960:order-3 upto-960:col-span-full upto-960:grid upto-960:grid-cols-6 upto-960:gap-1">{CATS.map(([k]) => <span key={k} className="grid gap-0.5"><Tile d={d} k={k} rule={rules.find(r => r.key === k)} best={score(d, k)?.score != null && Math.round(score(d, k)!.score!) === most[k]}/><small className="hidden text-muted text-[10px] text-center upto-960:block">{SHORT[k]}</small></span>)}</span>
          <span className="text-right text-[24px] font-light tracking-[-.03em] tabular-nums">{two(d.overall)}</span>
          <span className="text-right text-[12.5px] leading-[1.35] upto-960:order-4 upto-960:col-span-full upto-960:text-left"><b className="font-[650]">{s.clear ? 'Clear' : 'Close'}</b>{next && <small className="block text-muted text-[11.5px] upto-960:inline upto-960:ml-2">{surname(next.driver.name)}, {place(next.race.name)} {two(next.overall)}</small>}</span>
        </button> })}
    </div>
    <Method m={bestDrives} c={{ rules }} notes={notes} lead="87 is an average drive in that car; more is beyond it. Pick a season to see its ten best drives."/>
  </Card>
}
const cap = (s: string) => (s.slice(0, 1).toUpperCase() + s.slice(1)).replace(/\.$/, '')

/** One season: its ten best drives, and what made the picked one. */
function Season({ s, years, at, pick, rules }: { s: RatingDriveSeason; years: number[]; at: number; pick: (y: number, drive?: number) => void; rules: RatingRule[] }) {
  const d = s.drives[at], used = d.categories.filter(c => c.score != null), ws = used.reduce((a, c) => a + c.weight, 0) || 1
  const low = Math.min(...s.drives.map(x => x.overall)) - .15, wide = s.drives[0].overall - low
  // how far each score took the drive above or below the average drive
  const part = (k: string) => { const c = score(d, k); return c?.score == null ? null : (c.score - (rules.find(r => r.key === k)?.neutral ?? 87)) * c.weight / ws / 10 }
  const parts = CATS.map(([k, name]) => ({ k, name, c: score(d, k), v: part(k) })), hi = Math.max(.3, ...parts.map(p => p.v ?? 0)), lo = Math.min(0, ...parts.map(p => p.v ?? 0)), x = (v: number) => (v - lo) / (hi - lo) * 74
  return <Card eyebrow={`Season ${s.season}${s.running ? ' so far' : ''}`} title={`The best drives of ${s.season}`} table={sheet(s.drives, { Place: (_, i) => i + 1, 'Grand Prix': x => gp(x), Driver: x => x.driver.name, Team: x => teamDisplayName(x.team.name, s.season), ...Object.fromEntries(CATS.map(([k, name]) => [name, (x: RatingDrive) => score(x, k)?.score])), Rating: x => x.overall })}
    actions={<><span className="upto-960:hidden"><Segments label="Season" options={years.map(String)} value={String(s.season)} change={y => pick(Number(y))}/></span>
      <span className="hidden upto-960:inline-flex"><ChampionshipPicker docked={false} label="Season" caption={String(s.season)} value={String(s.season)} options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={y => pick(Number(y))}/></span></>}>
    <div className="gap-11 grid grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] upto-1200:grid-cols-[minmax(0,1fr)] upto-1200:gap-8">
      <div><h3 className="mb-3 text-[14.5px] font-[650]">The ten best<small className="ml-2 text-muted text-[12.5px] font-[450]">race rating out of 10</small></h3>
        {s.drives.map((r, i) => <button type="button" key={r.race.event_key + r.driver.id} aria-pressed={i === at} onClick={() => pick(s.season, i + 1)} style={colour(r.team.name, s.season)}
          className="tint w-full min-h-11.5 px-2.5 gap-3 grid grid-cols-[20px_minmax(0,1fr)_120px_42px] items-center border-t border-line text-left text-ink text-[13.5px] cursor-pointer hover:bg-surface-hover aria-pressed:border-transparent aria-pressed:rounded-xl aria-pressed:bg-pressed upto-700:grid-cols-[18px_minmax(0,1fr)_42px]">
          <span className="text-muted">{i + 1}</span>
          <span className="grid grid-cols-[4px_minmax(0,1fr)] gap-x-2.5 items-center"><i className="row-span-2 w-1 h-7.5 rounded-[3px] bg-(color:--series)"/><b className="font-[650] truncate">{r.driver.name}</b><small className="text-muted text-[12px] truncate">{gp(r)} · {r.facts.grid ? `P${r.facts.grid}` : 'pit lane'} to P{r.facts.finish}</small></span>
          <span className="upto-700:hidden"><i className="block h-1.5 rounded-[3px] bg-(color:--series)" style={{ width: `${(r.overall - low) / wide * 100}%` }}/></span>
          <b className="text-right font-[650] tabular-nums">{two(r.overall)}</b></button>)}</div>
      <div><h3 className="mb-3 text-[14.5px] font-[650]">{d.driver.name}, {gp(d)}<small className="ml-2 text-muted text-[12.5px] font-[450]">what made it</small></h3>
        <p className="mb-3.5 gap-x-5.5 gap-y-1.5 flex flex-wrap items-baseline text-muted text-[13px]"><span><b className="text-ink text-[34px] font-light tracking-[-.035em] tabular-nums">{two(d.overall)}</b> out of 10</span>
          <span>{teamDisplayName(d.team.name, s.season)}</span><span>started <b className="text-ink text-[17px] font-semibold">{d.facts.grid ? `P${d.facts.grid}` : 'pit lane'}</b></span><span>finished <b className="text-ink text-[17px] font-semibold">P{d.facts.finish}</b></span></p>
        {parts.map(({ k, name, c, v }) => <div key={k} className="min-h-13 py-1.5 gap-x-3.5 gap-y-0.5 grid grid-cols-[92px_34px_128px_minmax(0,1fr)] items-center border-t border-line text-[13.5px] upto-700:grid-cols-[92px_34px_minmax(0,1fr)]">
          <b className="font-[650]">{name}</b><b className="text-right text-[15px] tabular-nums">{whole(c?.score)}</b>
          <span className="relative h-5.5">{v != null && <><i className="absolute inset-y-0 w-px bg-muted opacity-60" style={{ left: `${x(0)}%` }}/><i className={`absolute top-1.5 h-2.5 rounded-[3px] ${v < 0 ? 'bg-worse' : 'bg-better'}`} style={{ left: `${x(Math.min(0, v))}%`, width: `${Math.abs(x(v) - x(0))}%` }}/>
            <em className="absolute top-px not-italic text-[12px] font-[650] tabular-nums whitespace-nowrap" style={{ left: `calc(${x(Math.max(0, v))}% + 6px)` }}>{v < -.005 ? '−' : v > .005 ? '+' : ''}{Math.abs(v).toFixed(2)}</em></>}</span>
          <span className="text-muted text-[13px] leading-[1.4] upto-700:col-span-full">{c ? cap(said(c)) : ''}</span></div>)}</div>
    </div>
    <p className="mt-4 text-muted text-[12.5px]">{s.rated} rated drives in {s.races} Grands Prix{s.running ? ' so far' : ''}. The bars: how far each score took this drive above or below the average drive. <Link className="underline" to={`/ratings/${s.season}/${d.race.round}`}>Everyone in that race →</Link></p>
  </Card>
}
