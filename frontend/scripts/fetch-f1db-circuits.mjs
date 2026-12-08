// Downloads F1DB's circuit layout drawings (one SVG per F1DB layout id, white stroke) of a pinned release into
// public/circuits/f1db/, for the circuit tiles. F1DB is CC BY 4.0: the attribution is in public/circuits/f1db/SOURCE.md
// and on the pages that show them.
//
//   bun scripts/fetch-f1db-circuits.mjs v2026.22.0
import { mkdir, writeFile } from 'node:fs/promises'

const release = process.argv[2]
if (!/^v\d{4}\.\d+\.\d+$/.test(release ?? '')) throw new Error('usage: bun scripts/fetch-f1db-circuits.mjs <release, e.g. v2026.22.0>')
const out = new URL('../public/circuits/f1db/', import.meta.url)
const tree = await (await fetch(`https://api.github.com/repos/f1db/f1db/git/trees/${release}?recursive=1`)).json()
if (tree.truncated) throw new Error('the repository tree came back truncated')
const files = tree.tree.map(t => t.path).filter(p => p.startsWith('src/assets/circuits/white/') && p.endsWith('.svg'))
if (!files.length) throw new Error('no circuit drawings in ' + release)
await mkdir(out, { recursive: true })
for (const path of files) {
  const r = await fetch(`https://raw.githubusercontent.com/f1db/f1db/${release}/${path}`)
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  await writeFile(new URL(path.split('/').pop(), out), await r.text())
}
await writeFile(new URL('SOURCE.md', out), `# F1DB circuit layout drawings

One SVG per F1DB circuit layout id (\`<circuit>-<n>\`), white stroke on a 500 x 500 canvas, from F1DB ${release}
(https://github.com/f1db/f1db, \`src/assets/circuits/white\`), licensed CC BY 4.0
(https://creativecommons.org/licenses/by/4.0/). Unchanged copies; written by \`scripts/fetch-f1db-circuits.mjs ${release}\`.
`)
console.log(`${files.length} drawings from F1DB ${release}`)
