import { Segments } from '../championship/Segments'
import type { Kind } from './TeammateGraph'

const LABELS = { qualifying: 'Qualifying', race: 'Race pace' } as const

/** Qualifying or race pace: the same choice in every card of the page. */
export const KindSwitch = ({ kind, set }: { kind: Kind; set: (k: Kind) => void }) =>
  <Segments label="Session" options={Object.values(LABELS)} value={LABELS[kind]} change={v => set(v === LABELS.race ? 'race' : 'qualifying')}/>
