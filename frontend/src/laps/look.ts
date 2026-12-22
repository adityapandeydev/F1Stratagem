import type { Mode } from './road'

export type Cam = 'ride' | 'whole' | 'corner'
/** One picture of the lap: which camera, where every car is, and what the road shows. */
export type Look = {
  cam: Cam
  /** metres into the lap of every car, at the same moment */
  at: number[]
  /** the car the camera rides behind */
  follow: number
  /** the frozen turn (index) */
  turn: number
  mode: Mode
  /** the frozen corner's road shows the pedals (else `mode`) */
  pedals: boolean
  /** how far the reader has turned and tilted the whole lap or the corner (degrees) */
  yaw: number; tilt: number
}
/** Where something of the picture is on the screen (CSS pixels), for the labels over it. */
export type Spot = { id: string; x: number; y: number; on: boolean }
export interface Drawing {
  resize(width: number, height: number, scale: number): void
  frame(look: Look): Spot[]
  /** the point of the lap (m) nearest to a place on the screen, when one is near */
  near(x: number, y: number): number | null
  destroy(): void
}
/** Seconds between two cars of a frozen corner. */
export const EVERY = .3
/** Which side of the road's middle a car drives on, in shares of its half width: never the line it really took. */
export const lane = (k: number, n: number) => n < 3 ? (k ? .45 : -.45) : [-.64, .02, .66][k]
