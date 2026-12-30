import { useState } from 'react'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Method } from '../ui/Method'
import { titleGraph } from '../methods/championship'
import { Segments } from './Segments'
import type { Round } from './season'
import type { Division, Entry } from './standings'
import { TimingTower, type Metric } from './TimingTower'
import { sheet } from '../share/sheet'

export function Progression({ entries, rounds, year, division, loading }: { division: Division; entries: Entry[]; rounds: Round[]; year: number; loading: boolean }) {
  const [metric, setMetric] = useState<Metric>('Points')
  const [limit, setLimit] = useState<'Top 6'|'All'>('Top 6')
  return <Card className="flex flex-col" eyebrow="Points progression" title="The championship race" table={sheet(rounds, { Round: r => r.event.round, 'Grand Prix': r => r.event.name, ...Object.fromEntries((limit === 'All' ? entries : entries.slice(0, 6)).map(e => [e.name, (_: Round, i: number) => { const s = e.series[i]; return metric === 'Points' || metric === 'Together' ? s?.points : metric === 'Position' ? s?.position : s?.gap }])) })} actions={<>
    <Segments label="Chart metric" options={['Points','Together','Gap to leader','Position'] as const} value={metric} change={setMetric}/>
    <Segments label="Chart field" options={['Top 6','All'] as const} value={limit} change={setLimit}/>
  </>}>
    <div className="chart-well overflow-visible rounded-3xl border border-(color:--map-line) flex-1 grid items-center min-h-57.5 bg-[radial-gradient(ellipse_60%_70%_at_50%_62%,#5c6eff1c,transparent_72%)] bg-(color:--map-bg) [&&]:upto-780:min-h-43.75">
      {loading ? <Loading shape="lines"/> : rounds.at(-1)?.event.round === 1 ?
        <div className="p-6 justify-self-center max-w-[42ch] text-center"><strong className="block text-[18px] font-[650] tracking-[-.01em]">One round in.</strong><p className="mt-2 text-muted text-[14px] leading-[1.5]">The championship race takes shape from round 2. After one round, the standings are the whole story.</p></div>
        : entries.length && rounds.length ?
        <TimingTower key={metric+limit+rounds.at(-1)?.event.event_key} {...{ entries, rounds, metric, limit, year, division }}/> :
        <Empty>No round history available.</Empty>}
    </div>
    <Method m={titleGraph} lead={metric === 'Together' && rounds.length > 1 && <span className="gap-x-4 gap-y-1 flex flex-wrap items-center">
      <span className="gap-2 flex items-center"><i className="size-2.5 rounded-circle bg-[#ffd66b]"/>won the race</span><span>thicker: more points that weekend</span><span>the space between two: the points between them</span></span>}/>
  </Card>
}
