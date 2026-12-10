// Prova le capacità di un modello attraverso un indirizzo compatibile OpenAI.
// Uso: node scripts/prova-modello.mjs [modello] [indirizzo]
// La chiave, se serve, si passa nella variabile d'ambiente ARNIA_CHIAVE.
const model = process.argv[2] ?? 'llama3.2'
const base = (process.argv[3] ?? 'http://localhost:11434/v1').replace(/\/$/, '')
const key = process.env.ARNIA_CHIAVE

const headers = { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }
const post = (body) =>
  fetch(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify({ model, ...body }) })

const results = {}
async function check(name, run) {
  const start = Date.now()
  try {
    results[name] = { esito: 'sì', nota: await run(), ms: Date.now() - start }
  } catch (error) {
    results[name] = { esito: 'no', nota: String(error.message ?? error).slice(0, 160), ms: Date.now() - start }
  }
}

await check('elenco dei modelli', async () => {
  const data = await (await fetch(`${base}/models`, { headers })).json()
  const ids = data.data.map((m) => m.id)
  if (!ids.some((id) => id.startsWith(model))) throw new Error(`modello assente: ${ids.join(', ')}`)
  return ids.join(', ')
})

await check('risposta', async () => {
  const data = await (await post({ messages: [{ role: 'user', content: 'Rispondi solo con la parola: arnia' }] })).json()
  const text = data.choices[0].message.content.trim()
  if (!/arnia/i.test(text)) throw new Error(`risposta inattesa: ${text}`)
  return `"${text}", utilizzo riportato: ${data.usage ? 'sì' : 'no'}`
})

await check('istruzioni di sistema', async () => {
  const data = await (
    await post({
      messages: [
        { role: 'system', content: 'Rispondi sempre e solo in inglese, qualunque sia la lingua della domanda.' },
        { role: 'user', content: 'Di che colore è il cielo sereno di giorno?' },
      ],
    })
  ).json()
  const text = data.choices[0].message.content.trim()
  if (!/blue/i.test(text)) throw new Error(`istruzioni non seguite: ${text.slice(0, 80)}`)
  return `"${text.slice(0, 60)}"`
})

await check('streaming', async () => {
  const response = await post({ stream: true, messages: [{ role: 'user', content: 'Conta da 1 a 5.' }] })
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let chunks = 0
  let text = ''
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data: ') || line.includes('[DONE]')) continue
      const delta = JSON.parse(line.slice(6)).choices[0]?.delta?.content
      if (delta) {
        chunks += 1
        text += delta
      }
    }
  }
  if (chunks < 2) throw new Error(`un solo frammento: ${text}`)
  return `${chunks} frammenti`
})

await check('uso degli strumenti', async () => {
  const tools = [
    {
      type: 'function',
      function: {
        name: 'leggi_meteo',
        description: 'Restituisce il meteo attuale di una città.',
        parameters: { type: 'object', properties: { citta: { type: 'string' } }, required: ['citta'] },
      },
    },
  ]
  const messages = [{ role: 'user', content: 'Che tempo fa a Torino? Usa lo strumento.' }]
  const first = (await (await post({ messages, tools })).json()).choices[0].message
  const call = first.tool_calls?.[0]
  if (!call) throw new Error(`nessuna chiamata allo strumento: ${String(first.content).slice(0, 80)}`)
  const args = JSON.parse(call.function.arguments)
  if (call.function.name !== 'leggi_meteo' || !/torino/i.test(args.citta ?? '')) {
    throw new Error(`chiamata errata: ${call.function.name} ${call.function.arguments}`)
  }
  messages.push(first, { role: 'tool', tool_call_id: call.id, content: 'Nebbia, 4 gradi.' })
  const second = (await (await post({ messages, tools })).json()).choices[0].message
  if (!/nebbia|4/i.test(second.content ?? '')) throw new Error(`risultato non usato: ${second.content}`)
  return `chiamata corretta e risultato usato: "${second.content.trim().slice(0, 60)}"`
})

await check('uscita strutturata', async () => {
  const schema = {
    type: 'object',
    properties: { citta: { type: 'string' }, abitanti: { type: 'integer' } },
    required: ['citta', 'abitanti'],
    additionalProperties: false,
  }
  const data = await (
    await post({
      messages: [{ role: 'user', content: 'Dammi il capoluogo del Piemonte e una stima dei suoi abitanti.' }],
      response_format: { type: 'json_schema', json_schema: { name: 'citta', schema, strict: true } },
    })
  ).json()
  const value = JSON.parse(data.choices[0].message.content)
  if (typeof value.citta !== 'string' || !Number.isInteger(value.abitanti)) throw new Error('schema non rispettato')
  return JSON.stringify(value)
})

console.log(`Modello: ${model}  Indirizzo: ${base}`)
for (const [name, r] of Object.entries(results)) console.log(`- ${name}: ${r.esito} (${r.ms} ms) ${r.nota}`)
