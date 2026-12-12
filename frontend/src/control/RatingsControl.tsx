import { useEffect, useState } from 'react'
import { useApi } from '../api/useApi'
import { ApiError } from '../api/client'
import type { ControlRatingsRace, ControlDrive } from '../api/types/control-ratings-race'
import type { ControlRatingsSeason, ControlRaceRow } from '../api/types/control-ratings-season'
import { Card } from '../ui/Card'
import { ErrorState, Loading } from '../ui/States'
import { teamColourByName } from '../theme/teamColours'
import { control } from './controlApi'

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
  if (r.published) return { dot: 'on', text: 'Published' }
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
  return <div className="ctl-ratings">
    <aside className="ctl-rail">
      <Card>
        <div className="ctl-rail-head">
          <p className="eyebrow">Season</p>
          <div className="ctl-seg small" role="group" aria-label="Season">
            {seasons.data.seasons.map(s => <button key={s} type="button" aria-pressed={s === y} onClick={() => { setSeason(s); setRound(null) }}>{s}</button>)}
          </div>
        </div>
        {y != null && <p className="ctl-hint" style={{ marginTop: 10 }}>{y <= auto
          ? 'Published as computed. Corrections show on the site at once.'
          : 'A race reaches the site once you approve it.'}</p>}
        {data.status === 'loading' ? <Loading/> : data.status === 'error' ? <p className="ctl-error">Could not load the races.</p>
          : !races.length ? <p className="ctl-empty">No race of {y} is rated yet.</p>
          : <ul className="ctl-races">{races.map(x => { const st = raceState(x)
            return <li key={x.round}><button type="button" aria-current={view === 'race' && x.round === r} onClick={() => { setRound(x.round); setView('race') }}
              title={`${x.name}: ${st.text}${x.overrides ? `, ${x.overrides} correction${x.overrides > 1 ? 's' : ''}` : ''}`}>
              <span className="rnd">R{x.round}</span><span className="nm">{x.name.replace(' Grand Prix', '')}</span>
              <span className="meta">{x.overrides > 0 && <span className="edits">{x.overrides}</span>}{day(x.date)}<i className={'ctl-dot ' + st.dot}/></span>
            </button></li> })}</ul>}
        <div className="ctl-legend"><span><i className="ctl-dot on"/>On the site</span><span><i className="ctl-dot warn"/>To review</span>
          <span><b className="ctl-count">1</b>corrections</span></div>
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
    {!data ? <Loading/> : !rows.length ? <p className="ctl-empty">Nothing published for this season yet.</p>
      : <div className="ctl-table-wrap"><table className="ctl-table">
        <thead><tr><th className="num">#</th><th>Driver</th><th className="num">Races</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
        <tbody>{rows.map((d, i) => <tr key={d.driver.id}>
          <td className="num ctl-muted">{i + 1}</td>
          <td><span className="ctl-driver"><i style={{ background: teamColourByName(d.team.name, data.season, 'dark') }}/>{d.driver.name}</span></td>
          <td className="num">{d.races}</td>
          <td className="num ctl-rating"><b>{d.scores.overall.toFixed(2)}</b></td>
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
    <div className="ctl-review-head">
      <div>
        <p className="eyebrow">Round {r.round} · {day(r.date)} {season}</p>
        <h2>{r.name}</h2>
      </div>
      <div className="ctl-approve">
        <span className={'ctl-tag ' + st.dot}><i className={'ctl-dot ' + st.dot}/>{st.text}</span>
        {r.approved_at
          ? <button type="button" className="ctl-btn" disabled={busy} onClick={() => act(() => control.withdraw(season, round))}>Withdraw approval</button>
          : <>
            <input className="ctl-input" placeholder="Approval note (optional)" value={note} onChange={e => setNote(e.target.value)}/>
            <button type="button" className="ctl-btn primary" disabled={busy} onClick={() => act(() => control.approve(season, round, note))}>
              {r.published ? 'Approve' : 'Approve and publish'}</button>
          </>}
        <button type="button" className="ctl-btn ghost" onClick={onSeason}>Season</button>
      </div>
    </div>
    <div className="ctl-tiles">
      <div className="ctl-tile"><b>{r.rated}</b><span>rated</span></div>
      <div className="ctl-tile"><b>{r.not_rated}</b><span>did not finish (not rated)</span></div>
      <div className="ctl-tile"><b>{r.overrides}</b><span>your corrections</span></div>
      <div className="ctl-tile"><b>{r.published ? 'Yes' : 'No'}</b><span>on the site</span></div>
    </div>
    {error && <p className="ctl-error" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
    <div className="ctl-table-wrap"><table className="ctl-table">
      <thead><tr><th>Driver</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num" title={longName[k]}>{l}</th>)}<th/></tr></thead>
      <tbody>{data.drivers.map(x => <DriveRow key={x.driver.id} x={x} season={season} open={open === x.driver.id} busy={busy}
        toggle={() => setOpen(open === x.driver.id ? null : x.driver.id)}
        save={(changes, n) => act(async () => {
          // one correction after another: each answer is the race as it now stands
          let last: ControlRatingsRace | undefined
          for (const [cat, score] of changes) last = await control.override(season, round, x.driver.id, cat, score, n)
          return last!
        })}/>)}</tbody>
    </table></div>
    <p className="ctl-hint" style={{ marginTop: 16 }}>A corrected category replaces the computed score and the race rating is worked out again
      from the categories. Setting the race rating itself overrides it; it is the only way to rate a driver who did not finish, and that race
      then counts in his season. Clear a field to remove a correction. Corrected values are marked <i className="ctl-fix"/>.</p>
  </Card>
}

function DriveRow({ x, season, open, busy, toggle, save }: {
  x: ControlDrive; season: number; open: boolean; busy: boolean; toggle: () => void
  save: (changes: [string, number | null][], note: string) => Promise<boolean>
}) {
  const ov = (c: string) => x.overrides.find(o => o.category === c)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const field = (c: string) => draft[c] ?? (ov(c) ? String(ov(c)!.score) : '')
  const changed = Object.entries(draft).filter(([c, v]) => v.trim() !== (ov(c) ? String(ov(c)!.score) : ''))
  const bad = changed.find(([c, v]) => v.trim() !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > (c === 'overall' ? 10 : 100)))
  const shown = (c: string) => x.categories.find(k => k.key === c)
  const cancel = () => { setDraft({}); setNote(''); toggle() }
  const corrected = !!ov('overall') || x.categories.some(c => c.basis === 'reviewed')
  return <>
    <tr className={(x.rated ? '' : 'off ') + (open ? 'editing' : '')}>
      <td><span className="ctl-driver"><i style={{ background: teamColourByName(x.team.name, season, 'dark') }}/>{x.driver.name}
        {!x.rated && <small>DNF · {x.status.toLowerCase()}</small>}</span></td>
      <td className="num ctl-rating"><b>{x.rated ? fmt(x.overall, 2) : '–'}</b>{ov('overall') && <i className="ctl-fix"/>}
        {corrected && <small>computed {fmt(x.computed.overall, 2)}</small>}</td>
      {cats.map(([k]) => { const c = shown(k)
        return <td key={k} className="num" title={c?.detail}>{fmt(c?.score)}{c?.basis === 'reviewed' && <i className="ctl-fix"/>}</td> })}
      <td className="act"><button type="button" className={'ctl-btn small' + (open ? '' : ' ghost')} onClick={open ? cancel : toggle}>{open ? 'Close' : 'Correct'}</button></td>
    </tr>
    {open && <tr className="ctl-editor"><td colSpan={3 + cats.length}>
      <div className="ctl-fields">
        <label className="main">Race rating (0-10)<input className="ctl-input" inputMode="decimal" value={field('overall')} placeholder={fmt(x.computed.overall, 2)}
          onChange={e => setDraft(d => ({ ...d, overall: e.target.value }))}/></label>
        {cats.map(([k]) => <label key={k}>{longName[k]}<input className="ctl-input" inputMode="decimal" value={field(k)} disabled={!x.rated}
          placeholder={fmt(x.computed.categories?.[k] as number | null | undefined)} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))}/></label>)}
      </div>
      <div className="ctl-editor-foot">
        <input className="ctl-input" placeholder="Why (shown on the site with the corrected score)" value={note} onChange={e => setNote(e.target.value)}/>
        <button type="button" className="ctl-btn" onClick={cancel}>Cancel</button>
        <button type="button" className="ctl-btn primary" disabled={busy || !changed.length || !!bad}
          onClick={async () => { if (await save(changed.map(([c, v]) => [c, v.trim() === '' ? null : Number(v)]), note)) setDraft({}) }}>
          Save{changed.length ? ` ${changed.length} change${changed.length > 1 ? 's' : ''}` : ''}</button>
      </div>
      {bad && <p className="ctl-error" style={{ marginTop: 8 }}>{longName[bad[0]]} takes 0 to {bad[0] === 'overall' ? 10 : 100}.</p>}
      {!x.rated && <p className="ctl-hint" style={{ marginTop: 8 }}>He did not finish: give a race rating to rate this race (its categories stay unrated).</p>}
      {x.overrides.length > 0 && <ul className="ctl-history">{x.overrides.map(o => <li key={o.category}>
        <b>{longName[o.category]}</b> set to {o.score}{o.note ? ` · ${o.note}` : ''} · {new Date(o.updated_at).toLocaleString()}</li>)}</ul>}
    </td></tr>}
  </>
}
