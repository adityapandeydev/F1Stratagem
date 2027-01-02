import type { LuckTitleSide, WithoutLuckTitles } from '../../api/types/without-luck-titles'
import { shorts } from '../../analysis/strike/figures'
import { luckTitles } from '../../methods/championship'
import { sheet } from '../../share/sheet'
import { teamCode } from '../../theme/teamCodes'
import { teamDisplayName } from '../../theme/teamColours'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { usePhone } from '../../ui/phone'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { colour } from '../standings'
import type { Side } from './figures'

/** From here on stops and safety cars are measured too. */
const MEASURED = 2018
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
type Who = { id: string; name: string; full: string; code: string; team: string; share: number }

/** Every finished season: how often each title goes to whom, and who really won it. */
export function Titles({ d, side, undone, season, open }: { d: WithoutLuckTitles; side: Side; undone: number; season: number; open: (season: number) => void }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(260, 1700, 2)
  const years = d.seasons.filter(s => s.over).map(s => {
    const of: LuckTitleSide = side === 'Drivers' ? s.drivers : s.teams, set = of.sets.find(x => x.undone === (undone & s.known)), names = shorts(of.people)
    const who = (id: string, share: number): Who => { const p = of.people.find(x => x.id === id), team = p?.team ?? '', name = side === 'Drivers' ? names.get(id) ?? id : teamDisplayName(team, s.season); return { id, share, team, name, full: side === 'Drivers' ? p?.name ?? id : name, code: side === 'Drivers' ? p?.code ?? '' : teamCode(name) } }
    const first = (set?.shares ?? [{ id: of.champion, share: 1 }]).map(x => who(x.id, x.share))
    return { y: s.season, champion: who(of.champion, 1), first, flip: first[0] && first[0].id !== of.champion }
  })
  const flips = years.filter(s => s.flip), n = years.length, L = phone ? 0 : 118, cw = (W - L) / n
  // labels that would touch stand on two levels
  const level = new Map<number, number>()
  let before = -Infinity, was = 1
  for (const s of flips) { const x = s.y * cw; was = x - before < (phone ? 32 : 118) ? 1 - was : 0; level.set(s.y, was); before = x }
  const two = [...level.values()].includes(1), row = phone ? 32 : 40, top = (phone ? 48 : 56) + (two ? row : 0), H = phone ? 120 : 150, foot = top + H, band = phone ? 16 : 24
  const tint = (w: Who, y: number, step: number) => colour(w.team, y, step)
  const title = !flips.length ? `All ${n} titles stay where they are` : `${WORDS[flips.length] ?? flips.length} of ${n} titles ${flips.length === 1 ? 'goes' : 'go'} to somebody else`
  const table = sheet(years, { Season: s => s.y, 'Really won by': s => s.champion.full, 'Without luck': s => s.first[0]?.full, 'In how many reruns (%)': s => Math.round((s.first[0]?.share ?? 0) * 1000) / 10, 'Next': s => s.first[1]?.full, 'Next (%)': s => s.first[1] && Math.round(s.first[1].share * 1000) / 10 })
  return <Card eyebrow={`Every season since ${years[0]?.y}`} title={title} table={table}>
    <div ref={el}><svg width={W} height={foot + band + 36} viewBox={`0 0 ${W} ${foot + band + 36}`} className="block overflow-visible" role="group" aria-label="Who wins every title without luck">
      {!phone && <><text x="0" y={top + H / 2 + 4} fontSize="13" fontWeight="650" className="fill-ink">Without luck</text><text x="0" y={foot + 8 + band / 2 + 5} fontSize="13" className="fill-muted">As it was</text></>}
      {years.map((s, i) => { const f = s.first[0], all = s.first.reduce((a, p) => a + p.share, 0) || 1, mid = cw / 2, lift = (level.get(s.y) ?? 0) * row
        let y = foot
        const parts = s.first.map(p => { const h = p.share / all * H; y -= h; return { p, y, h, step: p.id !== s.champion.id && p.team === s.champion.team ? 1 : 0 } }).filter(x => x.h >= 1.5)
        return <g key={s.y} transform={`translate(${L + cw * i} 0)`} role="button" tabIndex={0} aria-label={`${s.y}: ${f?.full}, really ${s.champion.full}`} onClick={() => open(s.y)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(s.y) } }} className="group cursor-pointer outline-none"
          {...tip({ who: String(s.y), rows: [...s.first.slice(0, 4).map(p => [p.full, p.share > .999 ? 'every rerun' : `${(p.share * 100).toFixed(p.share > .01 ? 0 : 1)} %`] as const), ['Really', s.champion.full] as const], go: 'show this season' })}>
          <rect y={top - 4} width={cw} height={H + band + 32} fill="transparent" className="group-hover:fill-surface-hover group-focus-visible:fill-surface-hover" rx="6"/>
          <g opacity={s.flip ? 1 : .34} className="transition-opacity duration-150 group-hover:opacity-100">
            {parts.map(({ p, y, h, step }) => { const gap = y > top + 1 ? 1 : 0; return <rect key={p.id} x="1.5" y={y + gap} width={Math.max(1, cw - 3)} height={Math.max(.5, h - gap)} rx={phone ? 2 : 5} style={tint(p, s.y, step)} className="tint fill-(--series)"/> })}
            <rect x="1.5" y={foot + 8} width={Math.max(1, cw - 3)} height={band} rx={phone ? 2 : 5} style={tint(s.champion, s.y, 0)} className="tint fill-(--series)"/></g>
          {(!phone || !(s.y % 5)) && <text x={mid} y={foot + band + 27} textAnchor="middle" fontSize="11" fontWeight={s.flip || s.y === season ? 750 : undefined} className={s.flip || s.y === season ? 'fill-ink' : 'fill-quiet'}>’{String(s.y).slice(2)}</text>}
          {s.flip && (phone ? <><text x={Math.min(mid, W - L - cw * i - 14)} y={top - 22 - lift} textAnchor="middle" fontSize="12" fontWeight="700" className="fill-ink">{f.code}</text><text x={mid} y={top - 8 - lift} textAnchor="middle" fontSize="10" className="fill-muted">’{String(s.y).slice(2)}</text></>
            : <>{lift > 0 && <path d={`M${mid} ${top - 4}v${4 - row}`} stroke="var(--line)"/>}<text x={mid} y={top - 27 - lift} textAnchor="middle" fontSize="14.5" fontWeight="700" className="fill-ink">{f.name}</text><text x={mid} y={top - 10 - lift} textAnchor="middle" fontSize="11.5" className="fill-muted">not {s.champion.name}</text></>)}
        </g> })}
      {years[0]?.y < MEASURED && <path d={`M${L + cw * (MEASURED - years[0].y)} ${top - 2}V${foot + band + 10}`} stroke="var(--text)" strokeOpacity=".35" strokeDasharray="2 4"/>}
    </svg></div>
    <Method m={luckTitles} lead="Height: how often each of them wins the title when the season is run again. Before 2018 (dotted line) only breakdowns are taken out. Click a season to open it."/>
  </Card>
}
