import { useState } from 'react'
import { Action } from '../ui/Action'
import { Dialog } from '../ui/InfoDialog'
import { CopyIcon, DownloadIcon } from '../ui/icons'
import { fileName, see } from './seen'
import { csv, readTable, save, tsv, type Cell, type Sheet } from './sheet'

const FIRST = 4, WIDE = 5
const shown = (v: Cell) => v == null || v === '' ? '–' : typeof v === 'number' ? String(v).replace('-', '−') : v

/** The table of a card as a file: its first rows, then the download. */
export function TableWindow({ card, table, onClose }: { card: HTMLElement; table?: () => Sheet; onClose: () => void }) {
  const [{ seen, data }] = useState(() => ({ seen: see(card), data: table ? table() : readTable(card) }))
  const now = [...seen.when, ...seen.filters].join(' · ')
  const cols = data.cols.slice(0, WIDE), rows = data.rows.slice(0, FIRST), more = data.rows.length - rows.length, wider = data.cols.length - cols.length
  const about = [[seen.title, now].join(' · '), ...(seen.method ? [`How it is measured: ${location.origin}/methods#${seen.method}`] : []),
    `F1 Stratagem · downloaded ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`]
  return <Dialog eyebrow="Download the table" title={seen.title} onClose={onClose}>
    <p className="-mt-1 text-muted text-[13px]">As you see it now: {now}</p>
    <div className="overflow-x-auto"><table className="[&&]:mt-4 text-[13.5px] [&_:is(th,td)]:text-left [&_:is(th,td)]:px-2.5 [&_:is(th,td)]:py-2.75">
      <thead><tr className="[&_th]:border-t-0 whitespace-nowrap">{cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} style={{ opacity: more > 0 && rows.length > 2 ? [1, .85, .6, .38][i] : 1 }}>{cols.map((_, k) => <td key={k} className="max-w-52 truncate">{shown(r[k])}</td>)}</tr>)}</tbody>
    </table></div>
    {(more > 0 || wider > 0) && <p className="mt-2 px-2.5 text-muted text-[13px]">{[more > 0 && `and ${more} more ${more === 1 ? 'row' : 'rows'}`, wider > 0 && `${more > 0 ? 'with' : 'and'} ${wider} more ${wider === 1 ? 'column' : 'columns'}`].filter(Boolean).join(', ')}</p>}
    <div className="mt-5 gap-2.5 grid grid-cols-[1.3fr_1fr] upto-640:grid-cols-1">
      <Action main icon={<DownloadIcon/>} label="Download CSV" done="Downloaded" run={() => save(new Blob([csv(data, about)], { type: 'text/csv;charset=utf-8' }), fileName(seen) + '.csv')}/>
      <Action icon={<CopyIcon/>} label="Copy the table" done="Copied" run={() => navigator.clipboard.writeText(tsv(data))} why={navigator.clipboard ? null : 'This browser cannot copy. Download it instead.'}/>
    </div>
    {seen.method && <p className="mt-4.5 pt-4 border-t border-line text-muted text-[12.5px]">How it is measured is linked in the file.</p>}
  </Dialog>
}
