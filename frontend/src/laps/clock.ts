// The playback time of the lap explorer. One beat a frame: the time of that frame is worked out and the picture painted from it in
// the same step, so the road always moves as far as the car drives in a frame. The page around it reads the time less often.
import { useEffect, useMemo, useRef, useState } from 'react'

export type Clock = {
  /** seconds into the lap, at this moment */
  readonly now: () => number
  /** calls `draw` once a frame with the frame's own time (ms); gives back how to stop */
  readonly each: (draw: (frame: number) => void) => () => void
}
/** How often the page around the picture follows while it plays (ms): the figures can still be read. */
const PAGE = 66

export function usePlayback(from: number, to: number, round: boolean) {
  const [t, setT] = useState(0), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1)
  const s = useRef({ t: 0, playing: false, rate: 1, from, to, round, last: 0, told: 0, draws: new Set<(frame: number) => void>() }).current
  Object.assign(s, { rate, from, to, round })
  const own = useMemo(() => {
    const seek = (v: number) => { s.t = v; setT(v) }
    const run = (on: boolean) => { if (on === s.playing) return; s.playing = on; s.last = 0; setPlaying(on); if (!on) setT(s.t) }
    const clock: Clock = { now: () => s.t, each: draw => { s.draws.add(draw); return () => { s.draws.delete(draw) } } }
    return { seek, run, clock }
  }, [s])
  useEffect(() => {
    let raf = 0
    const beat = (frame: number) => {
      raf = requestAnimationFrame(beat)
      if (s.playing) {
        // a frame that came very late (the window was hidden) counts as a short one: the cars never leap
        if (s.last) s.t += Math.min(100, Math.max(0, frame - s.last)) / 1000 * s.rate
        s.last = frame
        if (s.t > s.to || s.t < s.from) { if (s.round) s.t = s.from; else { s.t = Math.max(s.from, Math.min(s.to, s.t)); own.run(false) } }
        if (frame - s.told >= PAGE) { s.told = frame; setT(s.t) }
      }
      for (const draw of s.draws) draw(frame)
    }
    raf = requestAnimationFrame(beat)
    return () => cancelAnimationFrame(raf)
  }, [s, own])
  return { t, playing, rate, setRate, ...own }
}
