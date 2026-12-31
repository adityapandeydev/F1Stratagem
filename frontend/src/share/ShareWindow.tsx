import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Segments } from '../championship/Segments'
import { Action } from '../ui/Action'
import { Dialog } from '../ui/InfoDialog'
import { CopyIcon, DownloadIcon, LinkIcon, ShareIcon } from '../ui/icons'
import { drawCard, drawOwn, type Colours } from './draw'
import { linkTo } from './link'
import { SHAPES, type Picture, type Shape } from './Picture'
import { fileName, see, type Seen } from './seen'
import { save } from './sheet'

const LABEL = 'mb-2 text-quiet text-[11px] font-bold tracking-[.13em] uppercase'
const NAMES = Object.keys(SHAPES) as Shape[]
/** Text smaller than this in a wide picture is hard to read on a phone: another shape is offered first when it reads clearly better. */
const READABLE = 12.5

/** A card as a picture, ready to save, copy or send, and the link that opens the card again. */
export function ShareWindow({ card, own, label = 'Share this card', onClose }: { card: HTMLElement; own?: Picture; label?: string; onClose: () => void }) {
  const [seen] = useState<Seen>(() => see(card)), [link] = useState(() => linkTo(card))
  const [shape, setShape] = useState<Shape | null>(own ? own.shape ?? 'Wide' : null)
  const [colours, setColours] = useState<Colours>(() => document.documentElement.dataset.theme === 'light' ? 'Light' : 'Dark')
  const [page, setPage] = useState(own?.pages?.options[0] ?? '')
  const made = useRef(new Map<string, Promise<Blob>>())
  const draw = (s: Shape, c: Colours, p: string) => {
    const key = s + c + p
    let blob = made.current.get(key)
    if (!blob) { blob = own ? drawOwn(own.draw(s, p), s, c) : drawCard(seen, s, c).then(x => x.blob); made.current.set(key, blob); blob.catch(() => made.current.delete(key)) }
    return blob
  }
  useEffect(() => { // the shape in which this card reads best, unless one was picked meanwhile
    if (shape) return
    let gone = false
    const c = colours
    const ready = (s: Shape, blob: Blob) => { made.current.set(s + c, Promise.resolve(blob)); if (!gone) setShape(was => was ?? s) }
    void (async () => {
      try {
        const wide = await drawCard(seen, 'Wide', c)
        if (wide.text >= READABLE) return ready('Wide', wide.blob)
        const square = await drawCard(seen, 'Square', c)
        if (square.text > wide.text * 1.2) ready('Square', square.blob); else ready('Wide', wide.blob)
      } catch { if (!gone) setShape(was => was ?? 'Wide') }
    })()
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const title = own?.title ?? seen.title
  const name = (p = page) => fileName({ title, when: seen.when, filters: own ? [] : seen.filters }, [own?.pages ? p : '', shape].join(' ')) + '.png'
  const picture = (p = page) => draw(shape ?? 'Wide', colours, p)
  const together = own?.pages?.together.includes(page) ? own.pages : null
  const saveIt = async () => {
    for (const p of together?.together ?? [page]) { save(await picture(p), name(p)); await new Promise(r => setTimeout(r, 250)) }
  }
  const file = async (p: string) => new File([await picture(p)], name(p), { type: 'image/png' })
  const phone = matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] })
  const send = async () => navigator.share({ files: await Promise.all((together?.together ?? [page]).map(file)), title, url: link })
  const cannotCopy = !navigator.clipboard || typeof ClipboardItem === 'undefined' ? 'This browser cannot copy pictures. Save it instead.' : null
  const copy = () => navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })])

  return <Dialog eyebrow={label} title={title} onClose={onClose} size="w-[min(860px,calc(100%_-_24px))] max-h-[min(94dvh,980px)]">
    <div className="pt-1.5" data-share-window="">
      <Preview shape={shape} of={shape ? shape + colours + page : ''} picture={picture} alt={`${title}, as a picture`}/>
      <div className="mt-5 gap-x-8.5 gap-y-4 flex flex-wrap">
        {own?.pages && <div><p className={LABEL}>{own.pages.label}</p><Segments label={own.pages.label} options={own.pages.options} value={page} change={setPage}/></div>}
        <div><p className={LABEL}>Shape</p><Segments label="Shape" options={NAMES} value={shape ?? 'Wide'} change={setShape}/></div>
        <div><p className={LABEL}>Colours</p><Segments label="Colours" options={['Dark', 'Light'] as const} value={colours} change={setColours}/></div>
      </div>
      <div className="mt-5 gap-2.5 grid grid-cols-[1.2fr_1fr_1fr] upto-640:grid-cols-2">
        {phone ? <Action main icon={<ShareIcon/>} label="Share…" done="Shared" run={send} className="col-span-full"/> : null}
        <Action main={!phone} icon={<DownloadIcon/>} label={phone ? together ? 'Save both' : 'Save' : together ? together.save : 'Save picture'} done="Saved" run={saveIt} className={phone ? '' : 'upto-640:col-span-full'}/>
        {!phone && <Action icon={<CopyIcon/>} label={own?.pages ? 'Copy this page' : 'Copy picture'} done="Copied" run={copy} why={cannotCopy}/>}
        <Action icon={<LinkIcon/>} label="Copy link" done="Copied" run={() => navigator.clipboard.writeText(link)} why={navigator.clipboard ? null : 'This browser cannot copy. The address is in the bar above.'}/>
      </div>
      <p className="mt-3.5 text-muted text-[12.5px]">{seen.filters.length ? 'The link opens this card with the same filters.' : 'The link opens this card.'}</p>
    </div>
  </Dialog>
}

/** The picture as it will be saved. The last one stays until the next is drawn; the window eases to the new shape. */
function Preview({ shape, of, picture, alt }: { shape: Shape | null; of: string; picture: () => Promise<Blob>; alt: string }) {
  const box = useRef<HTMLDivElement>(null), [room, setRoom] = useState<{ w: number; h: number } | null>(null)
  const [shown, setShown] = useState<{ of: string; url: string; shape: Shape }[]>([]), [failed, setFailed] = useState(false), urls = useRef<string[]>([])
  useLayoutEffect(() => {
    const set = () => setRoom({ w: box.current!.clientWidth, h: Math.max(220, innerHeight - (innerWidth <= 640 ? 440 : 390)) })
    set(); addEventListener('resize', set); return () => removeEventListener('resize', set)
  }, [])
  useEffect(() => {
    if (!of || !shape) return
    let gone = false
    setFailed(false)
    picture().then(blob => { if (gone) return; const url = URL.createObjectURL(blob); urls.current.push(url); setShown(s => [...s.slice(-1), { of, url, shape }]) }, () => { if (!gone) setFailed(true) })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of])
  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), [])
  const now = shown.at(-1), [w, h] = SHAPES[(failed ? shape : now?.shape) ?? 'Wide'], k = room ? Math.min(room.w / w, room.h / h) : 0
  return <div ref={box} data-own-motion="" aria-busy={!!of && now?.of !== of && !failed} className="relative grid justify-items-center">
    <div className="relative overflow-hidden rounded-[12px] border border-line bg-canvas transition-[width,height] duration-280 ease-[cubic-bezier(.22,.8,.26,1)] motion-reduce:transition-none" style={room ? { width: w * k, height: h * k } : { width: '100%', aspectRatio: '1200/630' }}>
      {!now && !failed && <span className="sk-text absolute inset-0 [&&]:h-full [&&]:rounded-none" role="status" aria-label="Drawing the picture…"/>}
      {failed ? <p className="absolute inset-0 p-6 grid place-items-center text-center text-muted text-[14px]">This browser could not draw the picture. The link still works.</p>
        : shown.map((s, i) => <img key={s.url} src={s.url} alt={i === shown.length - 1 ? alt : ''} aria-hidden={i < shown.length - 1 || undefined}
          className="absolute inset-0 size-full object-contain animate-[info-fade_.22s_ease-out]"/>)}
    </div>
  </div>
}
