import type { CSSProperties } from 'react'
import type { StrikeCareer } from '../../api/types/strike-career'
import type { StrikeRate } from '../../api/types/strike-rate'
import { colour, fmt } from '../../championship/standings'
import { driverColours } from '../../theme/teamColours'
import { surname } from '../picked'

/* What the cards of "Strike rate" share: what can be counted and how it is said, and a career read at one of its races. */

export type Count = 'wins' | 'podiums' | 'poles' | 'points'
export type Side = StrikeRate['drivers'][number]
export type Person = Side['person']
/** A driver picked at the top of the page, with their colour (`tint` around it) and the name used where there is little room. */
export type Pick = { d: StrikeCareer; short: string; style: CSSProperties }

const many = (one: string, more: string) => (n: number) => n === 1 ? one : more

/** `done`: "had not ... yet". `share`: what was done in how much of the starts, after the name. `most`: "Nobody ... as Fangio". `end`: a corner of the field. */
export const COUNTS: Record<Count, { label: string; title: string; noun: (n: number) => string; had: (n: string) => string; share: (v: string) => string; done: string; most: string; of: string; end: string }> = {
  wins: { label: 'Wins', title: 'Wins', noun: many('win', 'wins'), had: n => `had won ${n}`, share: v => `won ${v} of their races`, done: 'won', most: 'won as often', of: 'of races won', end: 'winning' },
  podiums: { label: 'Podiums', title: 'Podiums', noun: many('podium', 'podiums'), had: n => `had ${n} podiums`, share: v => `stood on the podium in ${v} of their races`, done: 'stood on the podium', most: 'stood on the podium as often', of: 'of races on the podium', end: 'on the podium' },
  poles: { label: 'Poles', title: 'Poles', noun: many('pole', 'poles'), had: n => `had ${n} poles`, share: v => `took pole for ${v} of their races`, done: 'taken pole', most: 'took pole as often', of: 'of races with pole', end: 'on pole' },
  points: { label: 'In the points', title: 'Finishes in the points', noun: many('finish in the points', 'finishes in the points'), had: n => `had ${n} finishes in the points`, share: v => `scored points in ${v} of their races`, done: 'scored points', most: 'scored points as often', of: 'of races in the points', end: 'in the points' },
}
export const ORDER = Object.keys(COUNTS) as Count[]

/** How often it had been done by race n of the career (`at`: the race that brought each). */
export const after = (at: number[], n: number) => { let k = 0; while (k < at.length && at[k] <= n) k++; return k }
export const pct = (part: number, of: number) => `${(part / of * 100).toFixed(1)}\u00a0%`
export const races = (n: number) => `${fmt(n)} ${n === 1 ? 'race' : 'races'}`
export const and = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
export const years = (d: { first: number; last: number }) => d.first === d.last ? String(d.first) : `${d.first}–${d.last}`

/** The family name of each, with an initial where two of them have the same. */
export function shorts(people: { id: string; name: string }[]): Map<string, string> {
  const of = people.map(p => surname(p.name))
  return new Map(people.map((p, i) => [p.id, of.some((s, k) => k !== i && s === of[i]) ? `${p.name[0]}. ${of[i]}` : of[i]]))
}

/** The colour of the team they won most with (`tint` around it). */
export const own = (p: Person) => colour(p.team?.name, p.season)

/** The drivers picked, coloured as drivers are everywhere they are compared: by their last team. */
export function picks(ds: StrikeCareer[]): Pick[] {
  const people = ds.map(d => { const t = d.teams[d.teams.length - 1]; return { team: t.team.name, season: t.season } })
  const dark = driverColours(people, 'dark'), light = driverColours(people, 'light'), names = shorts(ds.map(d => d.person))
  return ds.map((d, i) => ({ d, short: names.get(d.person.id)!, style: { '--team-dark': dark[i], '--team-light': light[i] } as CSSProperties }))
}

/** Where they stood after race n: those who got that far first, by how much they had done and, when equal, who had done it sooner. */
export function standing(all: Pick[], count: Count, n: number) {
  return all.map(p => { const at = p.d.at[count], done = after(at, n); return { ...p, done, there: p.d.starts >= n, races: Math.min(n, p.d.starts), last: at[done - 1] ?? 0 } })
    .sort((a, b) => Number(b.there) - Number(a.there) || b.done - a.done || a.last - b.last)
}
