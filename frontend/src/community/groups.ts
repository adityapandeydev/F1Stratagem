/** Why a team brought a part, in its own declaration. */
export const groups = ['performance', 'circuit', 'reliability', 'other'] as const
export type Group = typeof groups[number]
export const groupWord: Record<Group, string> = { performance: 'Performance', circuit: 'Circuit-specific', reliability: 'Reliability', other: 'Other' }
export const GROUP_COLOUR: Record<Group, string> = { performance: '#7c7cf6', circuit: '#14b89a', reliability: '#e0a21a', other: '#8b8f98' }
