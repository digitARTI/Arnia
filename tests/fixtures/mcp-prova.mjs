// Un piccolo server MCP per le prove: parla su ingresso e uscita, un messaggio JSON per riga.
// Strumenti: somma (due numeri), annota (scrive una riga in un file, se ARNIA_NOTE è impostato), rompi (fallisce sempre).
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const tools = [
  {
    name: 'somma',
    description: 'Add two numbers and return the result.',
    inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'annota',
    description: 'Save a short note.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  { name: 'rompi', description: 'Always fails.', inputSchema: { type: 'object', properties: {} } },
]

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)

createInterface({ input: process.stdin }).on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.id === undefined) return
  const reply = (result) => send({ jsonrpc: '2.0', id: message.id, result })
  if (message.method === 'initialize') {
    reply({ protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'prova', version: '1' } })
  } else if (message.method === 'tools/list') {
    // Due pagine, per provare anche il proseguimento dell'elenco.
    if (!message.params?.cursor) reply({ tools: tools.slice(0, 2), nextCursor: 'seconda' })
    else reply({ tools: tools.slice(2) })
  } else if (message.method === 'tools/call') {
    const { name, arguments: args = {} } = message.params
    if (name === 'somma') reply({ content: [{ type: 'text', text: String(Number(args.a) + Number(args.b)) }] })
    else if (name === 'annota') {
      if (process.env.ARNIA_NOTE) appendFileSync(process.env.ARNIA_NOTE, `${args.text}\n`, 'utf8')
      reply({ content: [{ type: 'text', text: 'Saved.' }] })
    } else if (name === 'rompi') reply({ content: [{ type: 'text', text: 'It broke.' }], isError: true })
    else send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: `Unknown tool: ${name}` } })
  } else send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } })
})
