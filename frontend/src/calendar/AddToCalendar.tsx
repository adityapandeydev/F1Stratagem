import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Action } from '../ui/Action'
import { Dialog } from '../ui/InfoDialog'
import { CalendarIcon, DownloadIcon, LinkIcon } from '../ui/icons'

const LABEL = 'mt-5 mb-2 text-quiet text-[11px] font-bold tracking-[.13em] uppercase'
const CHOICES = [
  ['all', 'Every session', 'Practice, qualifying, sprint and race'],
  ['qualifying', 'Qualifying and race', 'With the sprint on sprint weekends'],
  ['race', 'Races only', 'One entry per weekend'],
] as const

/** Google, Apple and Outlook fetch the calendar from the site themselves: they cannot reach a site that only runs on this computer
 *  or in this home. */
const PRIVATE = /^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|[^.]+$)|\.(local|lan|home)$/

/** The season in the calendar a person already uses: followed, so changes arrive by themselves, or once as a file. */
export function AddToCalendar({ year, buttonClass }: { year: number; buttonClass: string }) {
  const [open, setOpen] = useState(false), [what, setWhat] = useState<typeof CHOICES[number][0]>('all')
  const path = `${location.host}/api/v1/calendar.ics${what === 'all' ? '' : `?sessions=${what}`}`, feed = `${location.protocol}//${path}`, webcal = `webcal://${path}`
  const why = PRIVATE.test(location.hostname) ? 'This works once the site is online: a calendar app cannot reach the address it has now. The file below works already.' : null
  const go = (url: string) => () => { if (url.startsWith('http')) window.open(url, '_blank', 'noopener'); else location.href = url }
  return <>
    <button type="button" className={buttonClass} aria-haspopup="dialog" onClick={() => setOpen(true)}><CalendarIcon/>Add to my calendar</button>
    {open && createPortal(<Dialog eyebrow={`${year} season`} title="Add to my calendar" onClose={() => setOpen(false)}>
      <fieldset><legend className={LABEL + ' [&&]:mt-2'}>What to add</legend>
        <div className="gap-2 grid">{CHOICES.map(([id, name, text]) => <label key={id} className="px-4.5 py-3 gap-3.5 rounded-[14px] border border-line flex items-center bg-surface cursor-pointer transition-[border-color,background] duration-150 hover:bg-surface-hover has-checked:border-ink has-focus-visible:[outline:2px_solid_var(--text)] has-focus-visible:outline-offset-2">
          <input type="radio" name="what-to-add" className="peer sr-only" checked={what === id} onChange={() => setWhat(id)}/>
          <i aria-hidden="true" className="size-4.5 flex-none rounded-circle border border-muted transition-[border-width,border-color] duration-150 peer-checked:border-[5.5px] peer-checked:border-ink"/>
          <span className="grid"><b className="text-[14.5px] font-[650]">{name}</b><small className="text-muted text-[12.5px]">{text}</small></span></label>)}</div></fieldset>
      <p className={LABEL}>Keep it up to date</p>
      <div className="gap-2 grid grid-cols-3">
        <Action label="Google" done="Opened" run={go('https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(webcal))} why={why}/>
        <Action label="Apple" done="Opened" run={go(webcal)} why={why}/>
        <Action label="Outlook" done="Opened" run={go(`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feed)}&name=${encodeURIComponent('F1')}`)} why={why}/>
        <Action className="col-span-full" icon={<LinkIcon/>} label="Copy the link for another app" done="Copied" run={() => navigator.clipboard.writeText(feed)} why={why}/>
      </div>
      <p className="mt-2.5 text-muted text-[12.5px] leading-normal">{why ?? 'When a session moves or a race is cancelled, your calendar follows by itself. The next season arrives the same way.'}</p>
      <p className={LABEL}>Or once</p>
      <Action className="w-full" icon={<DownloadIcon/>} label="Download the file (.ics)" done="Downloaded" run={() => {
        const a = document.createElement('a'); a.href = `/api/v1/seasons/${year}/calendar.ics${what === 'all' ? '' : `?sessions=${what}`}`; a.download = ''
        document.body.append(a); a.click(); a.remove() }}/>
      <p className="mt-2.5 text-muted text-[12.5px]">A file does not change after you add it.</p>
      <p className="mt-4.5 pt-4 border-t border-line text-muted text-[12.5px]">Times show in <b className="text-ink">your own time zone</b>, also when you travel.</p>
    </Dialog>, document.body)}
  </>
}
