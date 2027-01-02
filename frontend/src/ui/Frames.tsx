import type { CSSProperties } from 'react'
import { useWaiting } from '../motion/Hold'
import { Shape, type ShapeName } from './Shape'

/** One card still waiting for its data: what it holds, how tall it will be on a wide window, and its title and eyebrow when
 *  they do not depend on the data. */
type Frame = [shape: ShapeName, height: number, title?: string, eyebrow?: string]
/** Cards under each other; cards beside each other in one list, with their column widths. */
type Row = Frame | { side: Frame[]; cols?: string }
type Set = (year?: number) => Row[]

const two = (...side: Frame[]) => ({ side })
const podium = (h: number): Row => ({ side: [['bars', h - 64], ['bars', h], ['bars', h - 64]], cols: 'minmax(0,1fr) minmax(0,1.14fr) minmax(0,1fr)' })
const season = (y?: number, s = '') => `${y ?? ''} season${s}`

/** The cards of every view that loads its data in one go, in the order they appear. */
const SETS = {
  'circuit-fit': y => [['matrix', 782, 'Good everywhere, or only in places?'], ['matrix', 952, 'Which circuits suit which car, on paper', season(y, ' · every car, every circuit')], ['map', 648, undefined, season(y, ' · one car')]],
  'circuit-fit-race': () => [['map', 530], ['table', 737, 'Who it suits, and what happened']],
  'car-profile-race': () => [{ side: [['map', 722, 'Who was quickest in each section', 'The lap'], ['list', 722, undefined, 'What the lap is made of']], cols: 'minmax(0,1.55fr) minmax(0,1fr)' },
    ['bars', 709, 'Time lost to the best in each kind of section', 'Cars'], ['matrix', 753, 'The cars at a glance'], ['matrix', 1313, 'The lap, section by section'], ['matrix', 912, 'Every corner, apex speed', 'Corners']],
  'corner-ranks': y => [['bars', 655, 'Who is best in each type of corner', season(y, ' · qualifying')]],
  'season-corners': y => [['map', 885, 'What each circuit asks for', season(y, ' · qualifying')]],
  envelope: () => [['matrix', 818, 'Acceleration, braking and cornering']],
  'car-season': y => [['matrix', 1075, 'How the car changed through the season', season(y, ' · qualifying · one team, race by race')]],
  'who-gets-what': () => [['sides', 1160, 'Who gets what from the car']],
  'saturday-sunday': () => [['bars', 633, undefined, 'Saturday vs Sunday']],
  'top-speed': y => [['sides', 847, undefined, season(y, ' · qualifying')]],
  'top-speed-race': () => [['sides', 828, undefined, 'Qualifying'], ['ranges', 703, 'Every lap at the speed trap'], ['bars', 617, 'Gear and rpm at top speed', 'Gearing']],
  reliability: () => [['map', 870, 'What broke, and where it sits', 'Reliability'], ['matrix', 936, 'Engine by engine, car by car', 'Reliability']],
  'fastest-season': y => [['matrix', 1100, 'Who was quickest, race by race', season(y)]],
  'fastest-laps': () => [{ side: [['map', 582, 'Who owned each sector', 'Sectors'], ['figure', 582, undefined, 'Quickest lap']], cols: 'minmax(0,1.45fr) minmax(0,1fr)' }, ['lanes', 1000, 'Where every quickest lap lost its time', 'Fastest laps']],
  overtaking: y => [{ side: [['sides', 989, `${y}: places made on track`, 'Overtaking'], ['bars', 989, 'Passes per race', 'Races']], cols: 'minmax(0,1.5fr) minmax(0,1fr)' }],
  'overtaking-race': () => [['lines', 716, 'Grid, lap one, flag', "Each driver's race"], ['sides', 900, 'Who got away best', 'The start'], ['lanes', 524, 'Passes lap by lap', 'Overtaking']],
  'held-off-race': () => [['lanes', 880, undefined, 'Overtaking']],
  'held-off-season': () => [['bars', 929, undefined, 'Defence']],
  tenth: () => [['bars', 1327, undefined, 'Qualifying']],
  'tenth-race': () => [['bars', 1253, undefined, 'Qualifying']],
  starts: () => [['sides', 950, 'Who gets away best']],
  passing: y => [['lines', 809, 'Is there more overtaking?', `${y} against ${(y ?? 1) - 1}`], ['map', 881]],
  traffic: () => [two(['bars', 1031, 'Drivers', 'Clear air and traffic'], ['bars', 1031, 'Teams', 'Clear air and traffic'])],
  'race-events': () => [['bars', 629, 'Cars that did not finish', 'Reliability'], ['bars', 991, 'Safety cars by circuit', 'Neutralisations'], ['table', 1708, 'Every race', 'Race events']],
  'race-story': () => [['list', 415, 'What happened', 'Race summary'], ['lines', 595, 'Lap by lap', 'Positions'], ['lines', 641, 'Gap to the leader', 'Race trace'], ['ranges', 813, 'Every clean lap, driver by driver', 'Lap times']],
  'race-details': () => [['bars', 827, 'The details', 'Race summary']],
  strategies: () => [['table', 1142, undefined, 'Pit crews'], ['lanes', 1497, 'Stop first, or stay out?', 'Undercut and overcut · since 2018'], two(['bars', 1216, 'What a stop cost', 'Tracks'], ['bars', 1216, 'What stopping first gained', 'Tracks'])],
  'strategies-race': () => [['lanes', 667, 'Every stint', 'Strategies'], ['lanes', 503, 'When they stopped', 'Pit stops'], ['table', 710, 'What each plan was worth', 'Strategy families']],
  tyres: () => [two(['sides', 1005, 'Easier or harder on the tyres', 'Teams'], ['sides', 1005, 'Easiest and hardest', 'Drivers']), ['bars', 760, 'Which races ate the tyres', 'Races']],
  'tyres-race': () => [['lines', 718, 'What the tyres cost as they age'], ['lanes', 812, 'Every stint on its own', 'Stints']],
  'across-eras': () => [['figure', 425], two(['sides', 570, 'What they were good at', 'Each against the drivers of their own season'], ['bars', 570, 'What they won', 'Their results, with the car they had']), ['lines', 597, 'How quick they were, year by year']],
  eras: () => [['figure', 425], ['lines', 597, 'How quick they were, year by year'], ['network', 791, 'The teammate graph']],
  'best-drives': () => [['figure', 809, undefined, 'Every season since 2018'], ['table', 661]],
  champions: () => [['figure', 549, 'How hard was it to win?', 'Their titles, with an average driver in their place'], ['lines', 754, 'How close the field was', 'Every season since 1950'], ['dots', 640, 'The title car']],
  'dominant-cars': () => [['lanes', 1066, undefined, 'The car alone, its drivers taken out'], ['bars', 542, 'Who had the best car, and how alone it was'], ['lines', 622, undefined, 'The season as it happened'], ['dots', 770, 'Did the best car win?', 'Car and result']],
  driver: () => [['figure', 402, 'How hard was it to win?', 'Their titles, with an average driver in their place'], ['lines', 750, 'Their career, year by year'], ['lines', 692, 'How close the field was', 'Every season since 1950']],
  'cornering-style': () => [['lines', 957]],
  'driver-swap': () => [{ side: [['lanes', 890, undefined, 'Expected finishing position'], ['sides', 890, 'What he brings', 'Why']], cols: 'minmax(0,1.3fr) minmax(0,1fr)' }],
  rookies: () => [['lines', 811], ['matrix', 1033, 'Every rookie, race by race'], ['bars', 802, 'Who was quickest, and who learned fastest']],
  'turning-race': () => [['lines', 985, undefined, 'Turning point'], ['ranges', 540, undefined, 'How close they came']],
  'turning-season': () => [['lanes', 1040, undefined, 'Turning point']],
  comebacks: () => [['lines', 1040], ['bars', 515]],
  rewatch: () => [['map', 1282], ['matrix', 634]],
  'strike-rate': () => [['lines', 1142], ['bars', 501, undefined, 'Three ways to count'], ['dots', 1147]],
  teammates: y => [['lanes', 641, 'Every pair on one line', 'Tug of war'], ['bars', 745, 'Race by race', y ? `Teammates · ${y} season` : 'Teammates']],
  pace: y => [['bars', 1406, undefined, season(y)], ['lanes', 931, 'What the car could do, and what the drivers made of it']],
  ratings: () => [podium(568), ['matrix', 1255, 'Everyone, category by category', 'The whole field'], ['bars', 800, 'The season, drive by drive'], ['bars', 460, undefined, 'Head to head']],
  'ratings-all-time': () => [podium(468), ['lines', 698, 'The best of their time', 'Every career since 1950'], ['list', 1196, undefined, 'Every driver with 25 races or more']],
  'ratings-race': () => [podium(492), ['matrix', 1356, 'What everyone did with their car'], ['bars', 528, 'The drive, step by step'], ['bars', 560, undefined, 'Head to head']],
  drive: () => [['bars', 800, 'The season, drive by drive'], ['bars', 460, undefined, 'Head to head']],
  circuit: () => [['map', 681, undefined, 'Map'], ['lanes', 700, 'How the circuit changed, and who won on it'], ['table', 520, 'Drivers and constructors', 'Most wins'], ['table', 1743, undefined, 'Leaderboard']],
  seasons: () => [['matrix', 888, 'Every champion, and every run of titles', '1950 to today']],
  calendar: () => [{ side: [['globe', 798, 'Round by round', 'The route'], ['list', 798]], cols: 'minmax(0,1.6fr) minmax(0,1fr)' }, ['matrix', 363, undefined, 'The season, weekend by weekend']],
  laps: () => [['map', 800], { side: [['bars', 380, 'Sector by sector', 'Comparison'], ['bars', 380, 'Where the lap was won', 'Comparison']], cols: 'minmax(0,1fr) minmax(0,1fr)' }, ['lines', 830, 'Speed, pedals, gear and the gap', 'Telemetry']],
  'without-luck': y => [['lanes', 765, undefined, y ? `Drivers · ${y}` : undefined], ['figure', 452, undefined, 'The season’s luck'], ['matrix', 672, 'Where luck gave and took', 'Race by race'], ['bars', 460]],
  championship: () => [{ side: [['figure', 589, undefined, 'Leader'], ['lines', 589, 'The championship race', 'Points progression']], cols: 'minmax(295px,420fr) minmax(0,1044fr)' },
    { side: [['bars', 637, 'Points by team, split by driver', 'Constructors'], ['bars', 637, 'Points by power unit, split by team', 'Engine manufacturers'], ['bars', 637, 'Points by driver nationality', 'Nations']], cols: 'repeat(3,minmax(0,1fr))' }, ['table', 1300, undefined, 'Full standings']],
} satisfies Record<string, Set>

export type FrameSet = keyof typeof SETS

/** The cards of a view before their data: each in its place and at its size, with its title and its empty chart. */
export function Frames({ of, year, label = 'Loading…' }: { of: FrameSet; year?: number; label?: string }) {
  useWaiting(true)
  return <>
    {(SETS[of] as Set)(year).map((row, i) => Array.isArray(row) ? <Empty key={i} frame={row} label={i ? undefined : label}/>
      : <div key={i} className="gap-(--section-gap) grid grid-cols-(--cols) [&&]:upto-1100:grid-cols-[minmax(0,1fr)]" style={{ '--cols': row.cols ?? 'repeat(2,minmax(0,1fr))' } as CSSProperties}>
        {row.side.map((f, j) => <Empty key={j} frame={f} label={i + j ? undefined : label}/>)}</div>)}
  </>
}

function Empty({ frame: [shape, height, title, eyebrow], label }: { frame: Frame; label?: string }) {
  return <section className="card grid grid-rows-[auto_minmax(0,1fr)] from-1100:h-(--h)" data-frame="" style={{ '--h': height + 'px' } as CSSProperties}>
    <header className="card-head"><div className="min-w-0 flex-1">
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : <span className="sk-text block w-40 h-2.5"/>}
      {title ? <h2>{title}</h2> : shape !== 'figure' && <span className="sk-text block mt-3 w-[min(340px,70%)] h-5"/>}
    </div></header>
    <Shape name={shape} label={label} fill/>
  </section>
}
