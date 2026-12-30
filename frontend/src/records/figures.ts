import type { CSSProperties } from 'react'
import type { Event, RecordPerson, RecordPlace, Records, RecordValue } from '../api/types/records'
import { surname } from '../analysis/picked'
import { colour, engineTint, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'

export type Kind = 'drivers' | 'constructors' | 'engines' | 'nations'
export type Entry = Records['records'][number]
export type Reign = Entry['reigns'][number]

/** The colour somebody is drawn in, as `var(--c)` under TEAM_TONE: a driver in that of the team they won most with. */
export const tint = (kind: Kind, p: RecordPerson): CSSProperties => kind === 'engines' ? engineTint(p.name) : colour(kind === 'drivers' ? p.team?.name : kind === 'constructors' ? p.name : undefined, p.season)
export const named = (kind: Kind, p: RecordPerson) => kind === 'constructors' ? teamDisplayName(p.name, p.season) : p.name
/** The name where there is little room: a driver's family name. */
export const short = (kind: Kind, p: RecordPerson) => kind === 'drivers' ? surname(p.name) : named(kind, p)
/** The name in a sentence, and its verbs: a nation is its drivers. */
export const said = (kind: Kind, p: RecordPerson, of = named) => kind === 'nations' ? `${p.name} drivers` : of(kind, p)
export const verb = (kind: Kind, one: string, many: string) => kind === 'nations' ? many : one
/** Whom a row is about, for the marks of My garage. */
export const about = (kind: Kind, p: RecordPerson) => kind === 'drivers' ? { 'data-driver': p.id } : kind === 'constructors' ? { 'data-team': p.id } : {}

const many = (n: number, one: string) => `${fmt(n)} ${one}${n === 1 ? '' : 's'}`
/** A figure as it is read: the number, and what stands small beside it. */
export function figure(unit: string, v: RecordValue): [big: string, small: string] {
  if (v.years == null || v.days == null) return [fmt(v.value), '']
  return [String(v.years), `${v.years === 1 ? 'year' : 'years'} ${many(v.days, 'day')}`]
}
export const inWords = (unit: string, v: RecordValue) => figure(unit, v).filter(Boolean).join(' ')
/** The unit an axis or a short line shows: full years of an age. */
export const plain = (unit: string, value: number) => unit === 'age' || unit === 'span' ? String(Math.floor(value / 365.25)) : fmt(value)

/** "Abu Dhabi" of the Abu Dhabi Grand Prix. */
export const place = (e: Event) => e.name.replace(/ Grand Prix$/, '')
export const gp = (e: Event) => e.name.replace(/Grand Prix$/, 'GP')
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const date = (e: Event) => DAY.format(new Date(e.date + 'T00:00:00Z'))

/** What the figure was done with, at or in, or how long it has stood. */
export function detail(kind: Kind, r: Entry, p: RecordPlace = r.holder): string {
  if (p.with) return p.with.kind === 'team' ? teamDisplayName(p.with.name, p.event.season) : p.with.name
  if (p.from) return p.from.season === p.event.season ? `${gp(p.from)} to ${gp(p.event)} ${p.event.season}` : `${p.from.season} to ${p.event.season}`
  if (r.unit === 'age' || r.lowest) return `${gp(p.event)} ${p.event.season}`
  if (/without/.test(r.title)) return p.person.racing ? 'still racing' : `the last in ${p.event.season}`
  return `since ${r.since.season}`
}
/** "of 22" beside the wins of a season. */
export const outOf = (r: Entry) => r.holder.with?.races && r.unit === 'count' ? `of ${r.holder.with.races}` : ''

const DAYS = 864e5
/** Full years from one race to another. */
export const yearsBetween = (a: Event, b: Event) => Math.floor((Date.parse(b.date) - Date.parse(a.date)) / DAYS / 365.25)
export const forYears = (n: number) => n < 1 ? 'less than a year' : many(n, 'year')
