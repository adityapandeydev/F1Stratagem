import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DownloadIcon, ShareIcon } from '../ui/icons'
import { onTheWay } from '../motion/engine'
import { tip } from '../ui/tip'
import type { Picture } from './Picture'
import { cardOf } from './seen'
import type { Sheet } from './sheet'
import { ShareWindow } from './ShareWindow'
import { TableWindow } from './TableWindow'

/** What a card offers: `share` false for a card that is no picture of anything (a form, a list to pick from), or a picture of its
 *  own; `table` the table behind its chart, or false for figures that are not given out. */
export type Offer = { share?: boolean | Picture; table?: false | (() => Sheet) }
type Kit = Offer & { claim: (id: object) => () => void }

const Kits = createContext<Kit | null>(null)
/** Nothing inside has share or download buttons: forms, the control panel, live timing. */
export const NoShare = ({ children }: { children: ReactNode }) => <Off.Provider value>{children}</Off.Provider>
const Off = createContext(false)

/** Around a card: its two buttons stand in its notes row (beside the ? and the !); without one, `children` puts them last. */
export function CardKit({ share = true, table, children }: Offer & { children: (last: ReactNode) => ReactNode }) {
  const off = useContext(Off), [owner, setOwner] = useState<object | null>(null)
  const claim = useMemo(() => (id: object) => { setOwner(o => o ?? id); return () => setOwner(o => o === id ? null : o) }, [])
  const kit = useMemo(() => off || share === false ? null : { share, table, claim }, [off, share, table, claim])
  return <Kits.Provider value={kit}><Owner.Provider value={owner}>{children(kit && !owner && <div className="card-tools mt-4 flex justify-end"><Buttons kit={kit}/></div>)}</Owner.Provider></Kits.Provider>
}
const Owner = createContext<object | null>(null)

/** The buttons inside a card's notes row. The first row of a card has them. */
export function NotesTools() {
  const kit = useContext(Kits), owner = useContext(Owner), me = useRef({}).current
  const claim = kit?.claim
  useLayoutEffect(() => claim?.(me), [claim, me])
  return kit && owner === me ? <span className="card-tools ml-auto flex-none"><Buttons kit={kit}/></span> : null
}

const ROUND = 'size-7.5 flex-none rounded-circle border border-line grid place-items-center bg-surface text-muted cursor-pointer transition-[background,color,border-color] duration-150 hover:text-ink hover:bg-surface-hover aria-expanded:bg-ink aria-expanded:text-dialog aria-expanded:border-ink [&_svg]:size-3.75'

function Buttons({ kit }: { kit: Kit }) {
  const [open, setOpen] = useState<{ what: 'share' | 'table'; card: HTMLElement } | null>(null)
  const press = (what: 'share' | 'table') => (e: { currentTarget: Element }) => {
    // what is taken is the card as it stands, never a figure on its way to another
    const card = cardOf(e.currentTarget), until = performance.now() + 2500
    const take = () => { if (card.isConnected && onTheWay(card) && performance.now() < until) setTimeout(take, 40); else setOpen({ what, card }) }
    take()
  }
  return <span className="gap-2 inline-flex">
    <button type="button" className={ROUND} aria-label="Share this card" aria-haspopup="dialog" aria-expanded={open?.what === 'share'} onClick={press('share')} {...tip('Share this card')}><ShareIcon/></button>
    {kit.table !== false && <button type="button" className={ROUND} data-auto={kit.table ? undefined : ''} aria-label="Download the table" aria-haspopup="dialog" aria-expanded={open?.what === 'table'} onClick={press('table')} {...tip('Download the table')}><DownloadIcon/></button>}
    {open && createPortal(open.what === 'share'
      ? <ShareWindow card={open.card} own={typeof kit.share === 'object' ? kit.share : undefined} onClose={() => setOpen(null)}/>
      : <TableWindow card={open.card} table={kit.table || undefined} onClose={() => setOpen(null)}/>, document.body)}
  </span>
}
