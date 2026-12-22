/* A lap-time gap in percent or in seconds. The API measures in % and says how long the lap is that a card's figures can be read on. */

export const UNITS = ['Percent', 'Seconds'] as const
export type Unit = typeof UNITS[number]
export const signOf = (unit: Unit) => unit === 'Percent' ? '%' : 's'
/** What a figure in % is multiplied by to be shown in `unit`, on a lap of `lapS` seconds. */
export const perLap = (unit: Unit, lapS: number) => unit === 'Percent' ? 1 : lapS / 100
/** The lap a card's seconds stand for, in words. */
export const lapSaid = (lapS: number) => `${lapS.toFixed(lapS % 1 ? 1 : 0)} s`
