// Three-letter team codes for chart labels (owner, 2026-12-08): MER, MCL, FER, RBR for Red Bull Racing, RB for Racing Bulls
// and the RB entrant. Teams not listed: the first three letters of their name.
const codes: Record<string, string> = {
  'mercedes': 'MER', 'mclaren': 'MCL', 'ferrari': 'FER', 'red bull racing': 'RBR', 'red bull': 'RBR', 'racing bulls': 'RB',
  'visa cash app rb': 'RB', 'rb': 'RB', 'rb f1 team': 'RB', 'alphatauri': 'AT', 'toro rosso': 'STR', 'williams': 'WIL',
  'alpine': 'ALP', 'renault': 'REN', 'aston martin': 'AMR', 'racing point': 'RP', 'racing point force india': 'FI',
  'force india': 'FI', 'haas': 'HAA', 'haas f1 team': 'HAA', 'audi': 'AUD', 'cadillac': 'CAD', 'kick sauber': 'SAU',
  'sauber': 'SAU', 'alfa romeo': 'ALF', 'bmw sauber': 'BMW', 'brawn': 'BGP', 'lotus f1 team': 'LOT', 'team lotus': 'LOT',
  'red bull ford': 'RBF', 'red bull powertrains': 'RBP', 'honda': 'HON', 'tag heuer': 'TAG', 'honda rbpt': 'HRB',
  'manor': 'MAN', 'marussia': 'MAR', 'caterham': 'CAT', 'super aguri': 'SA', 'red bull racing honda': 'RBR',
}

/** A team's three-letter code for chart labels, from its display name. */
export function teamCode(name: string): string {
  const n = name.toLowerCase().trim()
  return codes[n] ?? name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
}
