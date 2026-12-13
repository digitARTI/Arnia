// Scarica il modello di embedding dei Documenti (multilingual-e5-small, quantizzato int8) in
// build/modelli/multilingual-e5-small/, da una revisione fissata di Hugging Face, e controlla lo sha256 di ogni file.
// Il pacchetto lo porta con sé (electron-builder.yml, extraResources): l'app non scarica niente.
// Uso: node scripts/modello-e5.mjs   (rifà solo i file che mancano o non coincidono)
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Repo, revisione e file con il loro sha256 stanno in scripts/modello-e5.json: li legge anche src/documents/embedder.ts
// (l'id del modello) e scripts/controllo-pacchetto.mjs (che i file siano nel pacchetto).
const {
  repo: REPO,
  revision: REVISION,
  files: FILES,
} = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'modello-e5.json'), 'utf8'))

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'build', 'modelli', 'multilingual-e5-small')

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject)
  })

let failed = false
for (const [name, expected] of Object.entries(FILES)) {
  const file = join(target, name)
  if (existsSync(file) && (await sha256(file)) === expected) {
    console.log(`già presente: ${name}`)
    continue
  }
  mkdirSync(dirname(file), { recursive: true })
  const url = `https://huggingface.co/${REPO}/resolve/${REVISION}/${name}`
  console.log(`scarico ${name}…`)
  // Nessun dato personale: solo un User-Agent generico.
  const response = await fetch(url, { headers: { 'User-Agent': 'arnia-build' } })
  if (!response.ok) {
    console.error(`${name}: risposta ${response.status} da ${url}`)
    failed = true
    continue
  }
  const partial = `${file}.parziale`
  await writeFile(partial, Buffer.from(await response.arrayBuffer()))
  const actual = await sha256(partial)
  if (actual !== expected) {
    rmSync(partial)
    console.error(`${name}: sha256 ${actual}, atteso ${expected}`)
    failed = true
    continue
  }
  renameSync(partial, file)
  console.log(`ok: ${name}`)
}

if (failed) {
  console.error('Il modello non è completo.')
  process.exit(1)
}
console.log(`Modello pronto in ${target}`)
