// Generates TypeScript types from the API contract (contracts/api/v1/*.schema.json) into src/api/types/.
// Run after a contract changes: bun run gen:api
import { compileFromFile } from 'json-schema-to-typescript'
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const src = join(import.meta.dirname, '../../contracts/api/v1')
const out = join(import.meta.dirname, '../src/api/types')
mkdirSync(out, { recursive: true })
const names = []
for (const f of readdirSync(src).filter(f => f.endsWith('.schema.json')).sort()) {
  const name = f.replace('.schema.json', '')
  const ts = await compileFromFile(join(src, f), {
    bannerComment: `/* Generated from contracts/api/v1/${f} by scripts/gen-api-types.mjs. Do not edit. */`,
    additionalProperties: false, unknownAny: true, style: { singleQuote: true, semi: false },
  })
  writeFileSync(join(out, name + '.ts'), ts)
  names.push(name)
}
console.log('generated', names.length, 'type files:', names.join(', '))
