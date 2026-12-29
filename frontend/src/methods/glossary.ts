/** The words the methods use, each in a line. A term in a method's text is underlined and shows this line in place. */
export const GLOSSARY = {
  clean: ['Clean lap', 'A lap with no car close ahead and no yellow, safety car or pit stop in it, so it shows the car and driver alone.'],
  measured: ['Measured lap', "A driver's fastest clean lap of the session: the lap the car's figures are read from."],
  section: ['Section', 'A straight, or a corner section from the end of one straight to the start of the next.'],
  apex: ['Apex speed', 'The lowest speed through a turn: how much speed the car kept in the corner.'],
  median: ['Median car', 'The car in the middle of the field: half are quicker, half are slower.'],
  carOnly: ['Car-only pace', "How quick the car is with its drivers' skill taken out. On one lap it is shown from 2008: before that the drivers' skill is not known surely enough to take it out."],
  skill: ['Skill', 'How quick a driver is with the car taken out, worked out mostly from teammates in the same car. It is the driver\'s lasting level plus the form they are in. How well a car suited them is not included.'],
  racePace: ['Race pace', 'Speed over a race distance, with fuel, tyre age and compound taken out. A lap close behind another car counts as the least the car could do.'],
  range: ['80 % range', 'Where the true figure lies eight times in ten. Wide means uncertain.'],
  pass: ['Pass', 'A position change on track between the ends of two laps: both cars running, neither stopping, the lap green.'],
  neutral: ['Neutralised lap', 'A lap under a safety car, a virtual safety car or a red flag. Positions and lap times on it say little.'],
  stint: ['Stint', 'The laps a driver ran on one set of tyres, from one stop to the next.'],
  tyreAge: ['Tyre age', 'Laps a set of tyres has done, counting any laps in an earlier session.'],
  undercut: ['Undercut', 'Stopping before the car ahead to pass it on fresh tyres while it stays out. Stopping later is an overcut.'],
  tow: ['Tow', "Running in a car's wake on a straight: less air to push through, so more speed."],
  potential: ['Potential', 'The place a car was good for that weekend, judged from its earlier races and the teammate that day, never from the drive being rated.'],
  dry: ['Dry session', 'A session in which nobody ran intermediate or wet tyres.'],
} as const

export type TermKey = keyof typeof GLOSSARY
