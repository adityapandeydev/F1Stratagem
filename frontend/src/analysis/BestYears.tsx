import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { bestYears } from '../methods/drivers'
import type { TypicalCareer } from '../api/types/typical-career'
import { KindSwitch } from './KindSwitch'
import type { Kind } from './TeammateGraph'
import { tip } from '../ui/tip'
import { sheet, stack } from '../share/sheet'

/* When drivers are at their best: a typical driver by year in F1 and by age. Every figure comes from the API. */

type Curve = TypicalCareer['by_year']
const ord = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')

export function BestYearsCard({ kind, setKind }: { kind: Kind; setKind: (k: Kind) => void }) {
  const state = useApi(signal => api.typicalCareer(kind, signal), [kind])
  const title = 'When drivers are at their best'
  if (state.status === 'loading') return <Card title={title}><Loading shape="lines"/></Card>
  if (state.status === 'error') return <Card title={title}>{state.error.status === 404 ? <Empty>Careers are not measured yet.</Empty> : <ErrorState message="The typical career could not be loaded." retry={() => location.reload()}/>}</Card>
  const { by_year: year, by_age: age } = state.data, top = Math.max(...[...year.points, ...age.points].map(p => p.behind.hi))
  return <Card eyebrow={`A typical driver, from ${year.peak.drivers} careers of four seasons or more · ${kind === 'race' ? 'race pace' : 'qualifying'}`} title={title} table={stack(...([['Year in F1', year], ['Age', age]] as const).map(([by, c]) => sheet(c.points, { By: () => by, 'Year or age': p => p.at, 'Behind their best (%)': p => p.behind.pct, '80 % range from (%)': p => p.behind.lo, 'to (%)': p => p.behind.hi })))} actions={<KindSwitch kind={kind} set={setKind}/>}>
    <div className="gap-x-8.5 gap-y-7 grid grid-cols-2 upto-900:grid-cols-1">
      <Side c={year} top={top} title="By year in F1" unit="year in F1" say={ord(year.peak.at) + ' year'} text={`best in their ${ord(year.peak.at)} year · could be the ${ord(year.peak.lo)} to the ${ord(year.peak.hi)}`}/>
      <Side c={age} top={top} title="By age" unit="age" say={String(age.peak.at)} text={`best at about ${age.peak.at} · could be ${age.peak.lo} to ${age.peak.hi}`}/>
    </div>
    <p className="gap-x-5 gap-y-2 mt-3.5 flex flex-wrap text-muted text-[12.5px]"><span>how far behind their own best a typical driver is, in % of lap time</span><span>shaded: the 80 % range</span></p>
    <Method m={bestYears} lead="Speed against the drivers of the same season, not results." notes={[
      kind === 'race' && ['Race pace', 'It starts in 1996, so there are far fewer long careers than in qualifying, and the best year is much less certain.'],
      ['One driver', 'This is the typical career. A single driver can be at their best much earlier or later: see the card "Their career, year by year" on the driver\'s page in History.']]}/>
  </Card>
}

function Side({ c, top, title, unit, say, text }: { c: Curve; top: number; title: string; unit: string; say: string; text: string }) {
  const W = 600, H = 262, L = 62, R = 14, T = 32, B = 46, P = c.points, a = P[0].at, b = P[P.length - 1].at, tick = top > .45 ? .2 : top > .2 ? .1 : .05
  const X = (v: number) => L + (v - a) / (b - a) * (W - L - R), Y = (v: number) => T + v / (top * 1.04) * (H - T - B)
  const path = (get: (p: typeof P[number]) => number, of = P) => of.map(p => `${X(p.at).toFixed(1)},${Y(get(p)).toFixed(1)}`).join('L')
  const every = b - a > 14 ? 2 : 1, w = (W - L - R) / (b - a)
  return <div className="min-w-0"><h3 className="text-[16px] font-bold">{title}</h3><p className="mb-1.5 text-muted text-[12.5px]">{text}</p>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="[&_text]:fill-muted [&_text]:text-[11.5px] upto-640:[&_text]:text-[17px]" role="img" aria-label={`${title}: ${text}`}>
      {Array.from({ length: Math.floor(top * 1.04 / tick) + 1 }, (_, i) => i * tick).map(v => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className="stroke-line"/>
        <text x={L - 9} y={Y(v) + 4} textAnchor="end">{v ? `−${v.toFixed(2)}` : 'best'}</text></g>)}
      <path d={`M${path(p => p.behind.lo)}L${path(p => p.behind.hi, [...P].reverse())}Z`} className="fill-better" opacity=".15"/>
      <path d={`M${path(p => p.behind.pct)}`} fill="none" className="stroke-better" strokeWidth="3" strokeLinejoin="round"/>
      <circle cx={X(c.peak.at)} cy={Y(0)} r="7" strokeWidth="2" className="fill-better stroke-canvas"/>
      <text x={X(c.peak.at)} y={Y(0) - 15} textAnchor="middle" className="[&&]:fill-ink font-[650]">{say}</text>
      {P.filter(p => (p.at - c.peak.at) % every === 0).map(p => <text key={p.at} x={X(p.at)} y={H - B + 20} textAnchor="middle" className={p.at === c.peak.at ? '[&&]:fill-ink font-bold' : ''}>{p.at}</text>)}
      <text x={(L + W - R) / 2} y={H - 5} textAnchor="middle">{unit}</text>
      {P.map(p => <rect key={p.at} x={X(p.at) - w / 2} y={T - 6} width={w} height={H - T - B + 6} className="fill-transparent hover:fill-ink-5" {...tip({ who: unit === 'age' ? `Age ${p.at}` : `${ord(p.at)} year in F1`, big: `${p.behind.pct.toFixed(2)} %`, say: 'behind their best', range: { at: p.behind.pct, lo: p.behind.lo, hi: p.behind.hi },
        foot: `80 % range: ${p.behind.lo.toFixed(2)} to ${p.behind.hi.toFixed(2)} %`, tone: 'var(--better)' })}/>)}
    </svg></div>
}
