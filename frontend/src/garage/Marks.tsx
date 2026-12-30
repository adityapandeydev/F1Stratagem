import { teamColourByName, type Mode } from '../theme/teamColours'
import { useGarage, type Picked } from './garage'

/** The marks of the picked driver and team on every page: rows say whom they are about (`data-driver`, `data-team`), and this rule
 *  lays a wash of the team's colour under those of the picks. It fades out on both sides and has no edge, so nothing stands close
 *  to the text. In a row of coloured cells (`data-cells`) it ends before the first
 *  one, so no cell changes its colour; a name pinned beside a sideways scroll (`data-pin`) carries it
 *  itself. In a chart, a picked tile is filled more strongly. Nothing at all while the marks are off. */
export function Marks() {
  const { driver, team, mark } = useGarage()
  if (!mark || !driver && !team) return null
  const tone = (mode: Mode) => [driver && `--garage-driver:${teamColourByName(driver.team, driver.season, mode)}`, team && `--garage-team:${teamColourByName(team.team, team.season, mode)}`].filter(Boolean).join(';')
  const rule = (of: 'driver' | 'team', p: Picked) => { const at = `.route-stage [data-${of}="${p.id}"]`, wash = (part: number) => `color-mix(in srgb,var(--series,var(--garage-${of})) ${part}%,transparent)`
    return `${at}:not(g){position:relative;isolation:isolate}
${at}:not(g)::after{content:"";position:absolute;z-index:-1;inset:1px var(--garage-out,-18px);pointer-events:none;background:linear-gradient(90deg,transparent,${wash(34)} var(--garage-in,26px),${wash(16)} 60%,transparent)}
${at}:is([data-cells],:has(>td.v-heat))::after{background:linear-gradient(90deg,transparent,${wash(34)} 34px,transparent 118px)}
${at}:has(>[data-pin])::after{content:none}${at}>[data-pin]{background-image:linear-gradient(90deg,transparent,${wash(34)} 34px,transparent)}
${at} stop:first-child{stop-opacity:.8}${at} stop:last-child{stop-opacity:.34}` }
  // a table that scrolls sideways would cut the wash off: there it fades in from the row's own edge
  const inside = '.route-stage :is(.overflow-x-auto,.overflow-auto,.tg-table-wrap){--garage-out:0px;--garage-in:90px}'
  return <style>{`${inside}:root{${tone('dark')}}:root[data-theme=light]{${tone('light')}}\n${[driver && rule('driver', driver), team && rule('team', team)].filter(Boolean).join('\n')}`}</style>
}
