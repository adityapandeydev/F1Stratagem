import { useEffect, useState } from 'react'
import { useApi } from '../api/useApi'
import { ApiError } from '../api/client'
import type { ControlRatingsRace, ControlDrive } from '../api/types/control-ratings-race'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { teamColourByName } from '../theme/teamColours'
import { control } from './controlApi'

const cats = [
  ['qualifying', 'Qualifying'], ['race_pace', 'Race pace'], ['racecraft', 'Racecraft'], ['consistency', 'Consistency'],
  ['result', 'Result'], ['overtaking', 'Overtaking'], ['defending', 'Defending'],
] as const
const day = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const num = (x: number | null | undefined, d = 0) => x == null ? '–' : x.toFixed(d)

/** Ratings control: a season's races with their state, and one race's drives to review, correct and approve. */
export function RatingsControl() {
  const seasons = useApi(signal => control.seasons(signal), [])
  const [season, setSeason] = useState<number | null>(null)
  const [round, setRound] = useState<number | null>(null)
  const y = season ?? (seasons.status === 'ok' ? seasons.data.seasons[0] ?? null : null)
  const [bump, setBump] = useState(0)
  const data = useApi(signal => y == null ? Promise.resolve(null) : control.season(y, signal), [y, bump])
  if (seasons.status === 'loading') return <Loading/>
  if (seasons.status === 'error') return <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
  const auto = seasons.data.auto_published_through
  return <div className="ctl-ratings">
    <div className="ctl-seasons" role="group" aria-label="Season">
      {seasons.data.seasons.map(s => <button key={s} type="button" aria-pressed={s === y} onClick={() => { setSeason(s); setRound(null) }}>{s}</button>)}
    </div>
    {y != null && <p className="ctl-note">{y <= auto
      ? `${y}: every race is published as computed; your corrections show on the site at once.`
      : `${y}: a race appears on the site only after you approve it.`}</p>}
    <div className="ctl-split">
      <Card eyebrow={`Season ${y ?? ''}`} title="Races" className="ctl-races">
        {data.status === 'loading' ? <Loading/> : data.status === 'error' ? <ErrorState message="Could not load the races."/> : !data.data ? <Loading/>
          : !data.data.races.length ? <Empty>No race of {y} is rated yet.</Empty>
          : <ul className="ctl-race-list">{data.data.races.map(r => <li key={r.round}>
            <button type="button" aria-current={r.round === round} onClick={() => setRound(r.round)}>
              <b>R{r.round}</b><span>{r.name}</span><small>{day(r.date)}</small>
              <em className={'ctl-state ' + (r.published ? 'on' : 'off')}>{r.published ? (r.approved_at ? 'approved' : 'published') : 'to review'}</em>
              {r.overrides > 0 && <em className="ctl-state edit">{r.overrides} edit{r.overrides > 1 ? 's' : ''}</em>}
            </button></li>)}</ul>}
      </Card>
      {round == null || y == null ? <Card title="Pick a race"><Empty>Choose a race to review its ratings.</Empty></Card>
        : <RaceEditor key={`${y}-${round}`} season={y} round={round} onChange={() => setBump(b => b + 1)}/>}
    </div>
    {data.status === 'ok' && data.data && data.data.standings.length > 0 && <Card eyebrow={`Season ${y}`} title="As the site shows it">
      <div className="tg-table-wrap"><table className="tg-table ctl-table">
        <thead><tr><th>#</th><th>Driver</th><th className="num">Races</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
        <tbody>{data.data.standings.filter(d => d.races >= 3).map((d, i) => <tr key={d.driver.id}><td className="num">{i + 1}</td><td>{d.driver.name}</td>
          <td className="num">{d.races}</td><td className="num"><b>{d.scores.overall.toFixed(2)}</b></td>
          {cats.map(([k]) => <td key={k} className="num">{num(d.scores[k as keyof typeof d.scores] as number | null)}</td>)}</tr>)}</tbody>
      </table></div>
    </Card>}
  </div>
}

function RaceEditor({ season, round, onChange }: { season: number; round: number; onChange: () => void }) {
  const [state, setState] = useState<{ data?: ControlRatingsRace; error?: string }>({})
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    const ctl = new AbortController()
    control.race(season, round, ctl.signal).then(d => setState({ data: d }), e => { if (!ctl.signal.aborted) setState({ error: (e as Error).message }) })
    return () => ctl.abort()
  }, [season, round])
  const act = async (f: () => Promise<ControlRatingsRace>) => {
    setBusy(true)
    try { setState({ data: await f() }); onChange() } catch (e) { setState(s => ({ ...s, error: e instanceof ApiError ? e.message : String(e) })) } finally { setBusy(false) }
  }
  if (!state.data) return state.error ? <Card title="Race"><ErrorState message={state.error}/></Card> : <Card title="Race"><Loading/></Card>
  const d = state.data
  const r = d.race
  return <Card eyebrow={`Round ${r.round} · ${day(r.date)} · ${r.rated} rated, ${r.not_rated} not rated`} title={r.name}
    actions={<div className="ctl-approve">
      {r.approved_at
        ? <><em className="ctl-state on">approved {new Date(r.approved_at).toLocaleDateString()}</em>
          <button type="button" className="b-btn" disabled={busy} onClick={() => act(() => control.withdraw(season, round))}>Withdraw approval</button></>
        : <><input className="ctl-input" placeholder="Approval note (optional)" value={note} onChange={e => setNote(e.target.value)}/>
          <button type="button" className="b-btn primary" disabled={busy} onClick={() => act(() => control.approve(season, round, note))}>
            {r.published ? 'Approve' : 'Approve and publish'}</button></>}
    </div>}>
    {state.error && <p className="ctl-error" role="alert">{state.error}</p>}
    <div className="tg-table-wrap"><table className="tg-table ctl-table">
      <thead><tr><th>Driver</th><th className="num">Computed</th><th className="num">Shown</th>{cats.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th/></tr></thead>
      <tbody>{d.drivers.map(x => <DriveRow key={x.driver.id} x={x} season={season} open={open === x.driver.id} busy={busy}
        toggle={() => setOpen(open === x.driver.id ? null : x.driver.id)}
        save={(changes, n) => act(async () => {
          // one correction after another: each answer is the race as it now stands
          let last: ControlRatingsRace | undefined
          for (const [cat, score] of changes) last = await control.override(season, round, x.driver.id, cat, score, n)
          return last!
        })}/>)}</tbody>
    </table></div>
    <p className="ctl-note">Shown = what the site shows: the computed rating with your corrections. A category you set replaces the computed
      score and the race rating is worked out again from the categories; setting the race rating itself overrides it, and is the only way
      to rate a driver who did not finish (that race then counts in his season). Clear a field to remove your correction.</p>
  </Card>
}

function DriveRow({ x, season, open, busy, toggle, save }: {
  x: ControlDrive; season: number; open: boolean; busy: boolean; toggle: () => void
  save: (changes: [string, number | null][], note: string) => void
}) {
  const ov = (c: string) => x.overrides.find(o => o.category === c)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const field = (c: string) => draft[c] ?? (ov(c) ? String(ov(c)!.score) : '')
  const changed = Object.entries(draft).filter(([c, v]) => v.trim() !== (ov(c) ? String(ov(c)!.score) : ''))
  const bad = changed.find(([c, v]) => v.trim() !== '' && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > (c === 'overall' ? 10 : 100)))
  const commit = () => {
    save(changed.map(([c, v]) => [c, v.trim() === '' ? null : Number(v)]), note)
    setDraft({})
  }
  const shown = (c: string) => x.categories.find(k => k.key === c)
  return <>
    <tr className={'ctl-row' + (x.rated ? '' : ' unrated')}>
      <td><span className="rt-team"><i style={{ background: teamColourByName(x.team.name, season, 'dark') }}/>{x.driver.name}</span>
        {!x.rated && <small className="ctl-dnf"> DNF · {x.status.toLowerCase()}</small>}</td>
      <td className="num">{num(x.computed.overall, 2)}</td>
      <td className="num"><b>{num(x.rated ? x.overall : null, 2)}</b>{ov('overall') && <i className="ctl-dot" title="your rating"/>}</td>
      {cats.map(([k]) => { const c = shown(k)
        return <td key={k} className="num" title={c?.detail}>{num(c?.score)}{c?.basis === 'reviewed' && <i className="ctl-dot" title="your correction"/>}</td> })}
      <td><button type="button" className="b-btn" onClick={toggle}>{open ? 'Close' : 'Edit'}</button></td>
    </tr>
    {open && <tr className="ctl-edit"><td colSpan={4 + cats.length}>
      <div className="ctl-fields">
        <label>Race rating (0-10)<input className="ctl-input" inputMode="decimal" value={field('overall')} placeholder={num(x.computed.overall, 2)}
          onChange={e => setDraft(d => ({ ...d, overall: e.target.value }))}/></label>
        {cats.map(([k, l]) => <label key={k}>{l} (0-100)<input className="ctl-input" inputMode="decimal" value={field(k)} disabled={!x.rated && !ov('overall')}
          placeholder={num(x.computed.categories?.[k] as number | null | undefined)} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))}/></label>)}
      </div>
      <div className="ctl-save">
        <input className="ctl-input wide" placeholder="Why (shown with the corrected score)" value={note} onChange={e => setNote(e.target.value)}/>
        <button type="button" className="b-btn primary" disabled={busy || !changed.length || !!bad} onClick={commit}>Save {changed.length ? `(${changed.length})` : ''}</button>
        {bad && <span className="ctl-error">{bad[0] === 'overall' ? 'The race rating' : 'A category'} takes 0 to {bad[0] === 'overall' ? 10 : 100}.</span>}
      </div>
      {x.overrides.length > 0 && <ul className="ctl-history">{x.overrides.map(o => <li key={o.category}>
        {o.category === 'overall' ? 'Race rating' : cats.find(c => c[0] === o.category)?.[1]} set to {o.score}{o.note ? `: ${o.note}` : ''}
        <small> · {new Date(o.updated_at).toLocaleString()}</small></li>)}</ul>}
    </td></tr>}
  </>
}
