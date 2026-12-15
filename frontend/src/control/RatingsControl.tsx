import { useEffect, useState } from 'react'
import { useApi } from '../api/useApi'
import { ApiError } from '../api/client'
import type { ControlRatingsRace, ControlDrive } from '../api/types/control-ratings-race'
import type { ControlRatingsSeason, ControlRaceRow } from '../api/types/control-ratings-season'
import { Card } from '../ui/Card'
import { ErrorState, Loading } from '../ui/States'
import { teamColourByName } from '../theme/teamColours'
import { control } from './controlApi'
import { tip } from '../ui/tip'

const ctlError = 'text-[color:var(--error,#f87171)] text-[13px]'
const ctlEmpty = 'py-7 text-center text-muted'
const ctlLegendSpan = 'gap-1.5 inline-flex items-center'
const ctlTableWrap = 'px-(--card-pad) mx-[calc(var(--card-pad)_*_-1)] overflow-x-auto'
const ctlTable = 'w-full border-collapse text-[13.5px] tabular-nums'
const ctlDriver = 'gap-2.5 inline-flex items-center font-semibold'
const ctlDriverI = 'rounded-[2px] flex-none w-0.75 h-4'
const ctlInput = 'focus:border-ink focus:[outline:none] placeholder:text-[color:var(--quiet,var(--muted))]'
const primaryClass = 'border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text hover:enabled:border-muted'
const ctlTile = 'px-3.5 py-3 gap-0.5 rounded-xl border border-line bg-surface grid'
const ctlTileB = 'text-[20px] font-bold tabular-nums'
const ctlFix = 'ml-1.25 size-1.5 rounded-circle inline-block bg-[#f5a524] align-[1px]'

const cats = [
  ['qualifying', 'Quali'], ['race_pace', 'Pace'], ['racecraft', 'Craft'], ['consistency', 'Consist.'],
  ['result', 'Result'], ['overtaking', 'Overtake'], ['defending', 'Defend'],
] as const
const longName: Record<string, string> = {
  overall: 'Race rating', qualifying: 'Qualifying', race_pace: 'Race pace', racecraft: 'Racecraft', consistency: 'Consistency',
  result: 'Result', overtaking: 'Overtaking', defending: 'Defending',
}
const day = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const fmt = (x: number | null | undefined, d = 0) => x == null ? '–' : x.toFixed(d)

function raceState(r: ControlRaceRow): { dot: string; text: string } {
  if (r.approved_at) return { dot: 'on', text: 'Approved' }
  if (r.published) return { dot: r.to_review ? 'warn' : 'on', text: 'Published' }
  return { dot: 'warn', text: 'To review' }
}

/** Ratings: a race rail on the left; on the right one race's drives to review, correct and approve, or the season as shown. */
export function RatingsControl() {
  const seasons = useApi(signal => control.seasons(signal), [])
  const [season, setSeason] = useState<number | null>(null)
  const [round, setRound] = useState<number | null>(null)
  const [view, setView] = useState<'race' | 'season'>('race')
  const [bump, setBump] = useState(0)
  const y = season ?? (seasons.status === 'ok' ? seasons.data.seasons[0] ?? null : null)
  const data = useApi(signal => y == null ? Promise.resolve(null) : control.season(y, signal), [y, bump])
  const races = data.status === 'ok' && data.data ? data.data.races : []
  // the latest race is open by default
  const r = round ?? (races.length ? races[races.length - 1].round : null)
  if (seasons.status === 'loading') return <Loading/>
  if (seasons.status === 'error') return <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
  const auto = seasons.data.auto_published_through
  return <div className="gap-5.5 grid grid-cols-[300px_minmax(0,1fr)] items-start [&&]:upto-1400:grid-cols-[1fr]">
    <aside className="ctl-rail top-4 gap-3.5 sticky grid">
      <Card>
        <div className="px-1.5 gap-2.5 flex items-center justify-between">
          <p className="eyebrow">Season</p>
          <div className="small p-0.75 gap-0.5 rounded-pill border border-line inline-flex bg-surface" role="group" aria-label="Season">
            {seasons.data.seasons.map(s => <button className="px-3 py-1.25 rounded-pill text-muted text-[12.5px] font-semibold whitespace-nowrap hover:text-ink aria-pressed:bg-transparent aria-pressed:bg-(image:--tab-ink) aria-pressed:[box-shadow:var(--tab-ink-shadow,none)] [&&]:aria-pressed:text-tab-ink-text" key={s} type="button" aria-pressed={s === y} onClick={() => { setSeason(s); setRound(null) }}>{s}</button>)}
          </div>
        </div>
        {y != null && <p className="ctl-hint" style={{ marginTop: 10 }}>{y <= auto
          ? 'Published. A review shows on the site at once, also in the season.'
          : 'A race reaches the site once you approve it, or by itself five days after the race.'}</p>}
        {data.status === 'loading' ? <Loading/> : data.status === 'error' ? <p className={`ctl-error ${ctlError}`}>Could not load the races.</p>
          : !races.length ? <p className={ctlEmpty}>No race of {y} is rated yet.</p>
          : <ul className="mt-1 overflow-y-auto max-h-[calc(100vh_-_230px)] [scrollbar-width:thin] [scrollbar-color:var(--line)_transparent] upto-1400:gap-x-1.5 upto-1400:gap-y-0.5 upto-1400:grid upto-1400:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">{races.map(x => { const st = raceState(x)
            return <li key={x.round}><button className="px-2.5 gap-2 rounded-[10px] w-full h-(--row) grid grid-cols-[34px_minmax(0,1fr)_auto] items-center text-ink text-left relative hover:bg-[color:var(--surface-hover,var(--surface))] [&&]:aria-current:bg-[color:var(--surface-2,var(--surface))] aria-current:before:left-0 aria-current:before:inset-y-2.5 aria-current:before:rounded-[2px] aria-current:before:w-0.75 aria-current:before:absolute aria-current:before:bg-ink aria-current:before:content-['']" type="button" aria-current={view === 'race' && x.round === r} onClick={() => { setRound(x.round); setView('race') }}
              {...tip({ who: x.name, side: st.text, rows: [x.reviews > 0 && ['Reviews', x.reviews] as const, x.to_review > 0 && ['To explain', x.to_review] as const].filter(r => !!r) })}>
              <span className="text-muted text-[12px] font-bold tabular-nums">R{x.round}</span><span className="truncate text-[13.5px]">{x.name.replace(' Grand Prix', '')}</span>
              <span className="gap-2 inline-flex items-center text-muted text-[12px] tabular-nums">{x.to_review > 0 && <span className="px-1.5 py-px rounded-pill border border-[#f5a524] text-[11px] font-bold text-[#f5a524]">{x.to_review}?</span>}{x.reviews > 0 && <span className="px-1.5 py-px rounded-pill border border-line text-[11px] font-bold text-ink">{x.reviews}</span>}{day(x.date)}<i className={'ctl-dot ' + st.dot}/></span>
            </button></li> })}</ul>}
        <div className="px-1.5 pt-2 gap-3 flex flex-wrap text-muted text-[11.5px]"><span className={ctlLegendSpan}><i className="ctl-dot on"/>On the site</span><span className={ctlLegendSpan}><i className="ctl-dot warn"/>To review</span>
          <span className={ctlLegendSpan}><b className="px-1.25 rounded-pill border border-line inline-grid items-center justify-items-center min-w-4.5 h-4 text-ink text-[10.5px] font-bold">1</b>reviewed</span></div>
      </Card>
    </aside>
    <section>
      {view === 'season' || r == null || y == null
        ? <SeasonCard data={data.status === 'ok' ? data.data : null} season={y} onBack={r != null ? () => setView('race') : undefined}/>
        : <RaceReview key={`${y}-${r}`} season={y} round={r} onSeason={() => setView('season')} onChange={() => setBump(b => b + 1)}/>}
    </section>
  </div>
}

function SeasonCard({ data, season, onBack }: { data: ControlRatingsSeason | null; season: number | null; onBack?: () => void }) {
  const rows = (data?.standings ?? []).filter(d => d.races >= 3)
  return <Card eyebrow={`Season ${season ?? ''}`} title="The season as the site shows it"
    actions={onBack && <button type="button" className="ctl-btn" onClick={onBack}>Back to the race</button>}>
    {!data ? <Loading/> : !rows.length ? <p className={ctlEmpty}>Nothing published for this season yet.</p>
      : <div className={ctlTableWrap}><table className={`ctl-table ${ctlTable}`}>
        <thead><tr><th className="num">#</th><th>Driver</th><th className="num">Races</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
        <tbody>{rows.map((d, i) => <tr key={d.driver.id}>
          <td className="num text-muted">{i + 1}</td>
          <td><span className={ctlDriver}><i className={ctlDriverI} style={{ background: teamColourByName(d.team.name, data.season, 'dark') }}/>{d.driver.name}</span></td>
          <td className="num">{d.races}</td>
          <td className="num"><b className="text-[15px]">{d.scores.overall.toFixed(2)}</b></td>
          {cats.map(([k]) => <td key={k} className="num">{fmt(d.scores[k as keyof typeof d.scores] as number | null)}</td>)}
        </tr>)}</tbody>
      </table></div>}
  </Card>
}

function RaceReview({ season, round, onSeason, onChange }: { season: number; round: number; onSeason: () => void; onChange: () => void }) {
  const [data, setData] = useState<ControlRatingsRace | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    const ctl = new AbortController()
    control.race(season, round, ctl.signal).then(setData, e => { if (!ctl.signal.aborted) setError((e as Error).message) })
    return () => ctl.abort()
  }, [season, round])
  // true when every step succeeded; a failure part-way (one correction stored, the next refused) reloads the race so the
  // table shows what was actually stored
  const act = async (f: () => Promise<ControlRatingsRace>): Promise<boolean> => {
    setBusy(true); setError(null)
    try {
      setData(await f()); onChange()
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e))
      control.race(season, round).then(d => { setData(d); onChange() }, () => {})
      return false
    } finally { setBusy(false) }
  }
  if (!data) return <Card>{error ? <ErrorState message={error}/> : <Loading/>}</Card>
  const r = data.race
  const st = raceState(r)
  return <Card>
    <div className="mb-4.5 gap-4 flex items-start justify-between flex-wrap">
      <div>
        <p className="eyebrow">Round {r.round} · {day(r.date)} {season}</p>
        <h2 className="mt-1 text-[22px] font-bold tracking-[-.015em]">{r.name}</h2>
      </div>
      <div className="ctl-approve gap-2 flex items-center">
        <span className={'ctl-tag ' + st.dot}><i className={'ctl-dot ' + st.dot}/>{st.text}</span>
        {r.approved_at
          ? <button type="button" className="ctl-btn" disabled={busy} onClick={() => act(() => control.withdraw(season, round))}>Withdraw approval</button>
          : <>
            <input className={`ctl-input ${ctlInput}`} placeholder="Approval note (optional)" value={note} onChange={e => setNote(e.target.value)}/>
            <button type="button" className={`ctl-btn ${primaryClass}`} disabled={busy} onClick={() => act(() => control.approve(season, round, note))}>
              {r.published ? 'Approve' : 'Approve and publish'}</button>
          </>}
        <button type="button" className="ctl-btn ghost bg-transparent" onClick={onSeason}>Season</button>
      </div>
    </div>
    <div className="mb-4.5 gap-2.5 grid grid-cols-4 [&&]:upto-700:grid-cols-2">
      <div className={ctlTile}><b className={ctlTileB}>{r.rated}</b><span className="text-muted text-[12px]">rated</span></div>
      <div className={ctlTile}><b className={ctlTileB}>{r.not_rated}</b><span className="text-muted text-[12px]">did not finish (not rated)</span></div>
      <div className={ctlTile}><b className={ctlTileB}>{r.reviews}{r.to_review > 0 && <span className="text-[#f5a524]"> · {r.to_review} open</span>}</b><span className="text-muted text-[12px]">your reviews{r.to_review > 0 && ' · no qualifying time: why?'}</span></div>
      <div className={ctlTile}><b className={ctlTileB}>{r.published ? 'Yes' : 'No'}</b><span className="text-muted text-[12px]">on the site</span></div>
    </div>
    {error && <p className={`ctl-error ${ctlError}`} role="alert" style={{ marginBottom: 12 }}>{error}</p>}
    <div className={ctlTableWrap}><table className={`ctl-table ${ctlTable}`}>
      <thead><tr><th>Driver</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num" {...tip(longName[k])}>{l}</th>)}<th/></tr></thead>
      <tbody>{data.drivers.map(x => <DriveRow key={x.driver.id} x={x} season={season} rules={data.rules} open={open === x.driver.id} busy={busy}
        toggle={() => setOpen(open === x.driver.id ? null : x.driver.id)}
        save={(category, reason, score, n) => act(() => control.review(season, round, x.driver.id, category, reason, score, n))}/>)}</tbody>
    </table></div>
    <p className="ctl-hint" style={{ marginTop: 16 }}>You say why a score does not tell about the driver; what that does is fixed, so the same reason always gives the same rating, and the
      race and the season are worked out again at once. A score by hand is the exception and needs its reason in words. Without a review a missing qualifying time counts as
      the average drive. Reviewed values are marked <i className={ctlFix}/>.</p>
  </Card>
}

/** What a review can say, and what it does: the same reason always has the same effect. */
const REASONS = [
  ['car_failure', 'The car failed', 'neutral'], ['stopped_by_others', 'Stopped by someone else', 'neutral'], ['nothing_to_gain', 'Nothing to gain', 'neutral'],
  ['own_mistake', "The driver's own mistake", 'last'], ['custom', 'Set a score by hand', 'custom'],
] as const
const reasonName = (r: string) => REASONS.find(x => x[0] === r)?.[1] ?? r
const NOTE_MIN = 20
type Draft = { category: string; reason: string; score: string; note: string }

function DriveRow({ x, season, rules, open, busy, toggle, save }: {
  x: ControlDrive; season: number; rules: ControlRatingsRace['rules']; open: boolean; busy: boolean; toggle: () => void
  save: (category: string, reason: string, score: number | null, note: string) => Promise<boolean>
}) {
  const of = (c: string) => x.reviews.find(o => o.category === c)
  const start = (category: string): Draft => { const o = of(category); return { category, reason: o?.reason ?? '', score: o?.score != null ? String(o.score) : '', note: o?.note ?? '' } }
  // a driver who did not finish has no categories: only his race rating can be set
  const [draft, setDraft] = useState<Draft>(() => start(x.rated ? 'qualifying' : 'overall'))
  const set = (d: Partial<Draft>) => setDraft(o => ({ ...o, ...d }))
  const custom = draft.reason === 'custom', overall = draft.category === 'overall', value = Number(draft.score)
  const most = overall ? 9.9 : 150, neutral = rules.find(r => r.key === draft.category)?.neutral
  const effect = REASONS.find(r => r[0] === draft.reason)?.[2]
  const problem = !draft.reason ? 'Choose a reason.' : !custom ? '' : draft.score.trim() === '' || !Number.isFinite(value) || value < 0 || value > most ? `A score from 0 to ${most}.`
    : draft.note.trim().length < NOTE_MIN ? `Say why, in at least ${NOTE_MIN} characters: it is shown highlighted on the site.` : ''
  const shown = (c: string) => x.categories.find(k => k.key === c)
  const waiting = x.categories.some(c => c.key === 'qualifying' && c.detail === 'no time set' && !c.review)
  return <>
    <tr className={(x.rated ? '' : 'off ') + (open ? 'editing' : '')}>
      <td><span className={ctlDriver}><i className={ctlDriverI} style={{ background: teamColourByName(x.team.name, season, 'dark') }}/>{x.driver.name}
        {!x.rated && <small className="text-muted font-medium text-[12px]">DNF · {x.status.toLowerCase()}</small>}
        {waiting && <small className="px-1.5 py-px rounded-pill border border-[#f5a524] text-[11px] font-bold text-[#f5a524]">why no time?</small>}</span></td>
      <td className="num"><b className="text-[15px]">{x.rated ? fmt(x.overall, 2) : '–'}</b>{of('overall') && <i className={ctlFix}/>}
        {x.reviews.length > 0 && <small className="block text-muted text-[11px] leading-[1.2]">computed {fmt(x.computed.overall, 2)}</small>}</td>
      {cats.map(([k]) => { const c = shown(k)
        return <td key={k} className="num" {...tip(c?.review ? { who: reasonName(c.review.reason), text: c.review.note } : c?.detail)}>{fmt(c?.score)}{c?.review && <i className={ctlFix}/>}</td> })}
      <td className="w-[1%] text-right"><button type="button" className={'ctl-btn small px-2.75 py-0 rounded-lg text-[12.5px] h-7.5 [&.ghost]:bg-transparent' + (open ? '' : ' ghost')} onClick={toggle}>{open ? 'Close' : 'Review'}</button></td>
    </tr>
    {open && <tr className="ctl-editor"><td colSpan={3 + cats.length}>
      <div className="gap-3 grid">
        <div className="gap-2 flex flex-wrap" role="group" aria-label="What to review">{[...(x.rated ? cats.map(([k]) => k as string) : []), 'overall'].map(k =>
          <button key={k} type="button" aria-pressed={draft.category === k} onClick={() => setDraft(start(k))} className="px-3 py-1.5 rounded-pill border border-line text-muted text-[12.5px] font-semibold hover:text-ink aria-pressed:bg-ink aria-pressed:text-canvas aria-pressed:border-ink">
            {longName[k]}{of(k) && <i className={ctlFix}/>}</button>)}</div>
        <div className="gap-2 flex flex-wrap" role="group" aria-label="Reason">{REASONS.filter(([r]) => overall ? r === 'custom' : r !== 'own_mistake' || draft.category === 'qualifying').map(([r, name, does]) =>
          <button key={r} type="button" aria-pressed={draft.reason === r} onClick={() => set({ reason: r, ...(r === 'custom' ? {} : { score: '' }) })}
            className={`px-3.5 py-2 rounded-xl border text-left text-[13px] font-semibold ${r === 'custom' ? 'border-[rgb(242_169_0/55%)]' : 'border-line'} bg-surface hover:bg-surface-hover aria-pressed:bg-surface-2 aria-pressed:border-ink`}>
            {name}<small className="block text-muted text-[11.5px] font-medium">{does === 'neutral' ? `counts as the average drive (${fmt(neutral)})` : does === 'last' ? 'counts as last place (30)' : 'only with a strong reason'}</small></button>)}</div>
        <div className="gap-2.5 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-end [&&]:upto-700:grid-cols-[minmax(0,1fr)]">
          {custom && <label className="gap-1.25 grid text-ink text-[11.5px] font-semibold w-32">{overall ? 'Race rating (0-9.9)' : 'Score (0-150)'}<input className={`ctl-input ${ctlInput}`} inputMode="decimal" value={draft.score} placeholder={overall ? fmt(x.computed.overall, 2) : fmt(x.computed.categories?.[draft.category])} onChange={e => set({ score: e.target.value })}/></label>}
          <label className={`gap-1.25 grid text-[11.5px] font-semibold ${custom ? 'text-[#f5a524]' : 'text-muted col-span-2 upto-700:col-span-1'}`}>{custom ? 'Why (required, highlighted under the ! of this race)' : 'Note (shown under the ! of this race)'}<input className={`ctl-input ${ctlInput}`} value={draft.note} maxLength={500} onChange={e => set({ note: e.target.value })}/></label>
          {of(draft.category) && <button type="button" className="ctl-btn" disabled={busy} onClick={async () => { if (await save(draft.category, '', null, '')) setDraft({ category: draft.category, reason: '', score: '', note: '' }) }}>Take back</button>}
          <button type="button" className={`ctl-btn ${primaryClass}`} disabled={busy || !!problem} {...tip(!!problem && { who: 'Cannot save yet', why: problem })} onClick={() => save(draft.category, draft.reason, custom ? value : null, draft.note)}>Save</button>
        </div>
        {problem && draft.reason && <p className={`ctl-error ${ctlError}`}>{problem}</p>}
        {effect === 'neutral' && <p className="ctl-hint">The {longName[draft.category].toLowerCase()} then says nothing about the driver, neither for nor against.</p>}
        {!x.rated && <p className="ctl-hint">A driver who did not finish: a race rating set by hand rates this race and counts in the season.</p>}
        {x.reviews.length > 0 && <ul className="gap-1 grid text-muted text-[12.5px]">{x.reviews.map(o => <li key={o.category}>
          <b className="text-ink font-semibold">{longName[o.category]}</b> · {reasonName(o.reason)}{o.score != null ? ` (${o.score})` : ''}{o.note ? ` · ${o.note}` : ''} · {new Date(o.updated_at).toLocaleString()}</li>)}</ul>}
      </div>
    </td></tr>}
  </>
}
