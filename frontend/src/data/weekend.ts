// Illustrative FP1 snapshot from docs/web-mockups/source/home.html.
// Each location is a fraction of the sampled circuit trace.
export const cars = [
  ['NOR', '#ff8a1f', .08], ['VER', '#5866ff', .135], ['PIA', '#ff8a1f', .21],
  ['RUS', '#2de2c6', .27], ['LEC', '#f21d2f', .33], ['ANT', '#2de2c6', .36],
  ['HAM', '#f21d2f', .415], ['ALB', '#49b9ff', .47], ['HAD', '#5866ff', .52],
  ['SAI', '#49b9ff', .56], ['ALO', '#19b97c', .6], ['LAW', '#b9c4ff', .66],
  ['BEA', '#ff9c9c', .7], ['GAS', '#ff70c6', .74], ['HUL', '#c7184a', .79],
  ['OCO', '#ff9c9c', .83], ['BOR', '#c7184a', .87], ['STR', '#19b97c', .91],
  ['LIN', '#b9c4ff', .95], ['COL', '#ff70c6', .985],
] as const

export const timing = [
  ['Lando Norris', '1:24.381', 'Leader'], ['Max Verstappen', '1:24.502', '+0.121'],
  ['Oscar Piastri', '1:24.617', '+0.236'], ['George Russell', '1:24.840', '+0.459'],
  ['Charles Leclerc', '1:24.913', '+0.532'], ['Kimi Antonelli', '1:25.077', '+0.696'],
  ['Lewis Hamilton', '1:25.164', '+0.783'], ['Alexander Albon', '1:25.402', '+1.021'],
] as const

export const weather = [
  ['Track', '41°'], ['Air', '29°'], ['Humidity', '48%'], ['Wind', '3.1'], ['Rain', '0%'],
] as const
