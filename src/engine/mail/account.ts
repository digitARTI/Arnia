// L'account di posta nel motore: la risposta di `secret.get { kind: 'imap' }` e la prova del collegamento
// (`mail.test`). La password arriva dal principale solo quando serve e non si scrive mai: né in archivio, né nel
// registro, né negli eventi (docs/tappa-3.md 2.7).
import { z } from 'zod'
import { checkAddress, checkHost, checkPort, isMicrosoft, securityOf, type MailLogin, type MailTestResult } from '../../shared/mail'
import { classify, type MailSource } from './source'

const LOGIN = z.strictObject({
  host: z.string(),
  port: z.number(),
  security: z.enum(['tls', 'starttls']),
  user: z.string(),
  password: z.string().min(1).max(1000),
})

/** Il valore di `secret.get { kind: 'imap' }` (JSON) come account, oppure null se non torna qualcosa. */
export function loginFromSecret(value: string): MailLogin | null {
  let data: unknown
  try {
    data = JSON.parse(value)
  } catch {
    return null
  }
  const parsed = LOGIN.safeParse(data)
  if (!parsed.success) return null
  const host = checkHost(parsed.data.host)
  const port = checkPort(parsed.data.port)
  const user = checkAddress(parsed.data.user) ?? (parsed.data.user.trim() && parsed.data.user.length <= 254 && !/[\r\n\0]/.test(parsed.data.user) ? parsed.data.user.trim() : null)
  // La sicurezza dipende dalla porta, non da ciò che dice il valore: 993 TLS, ogni altra STARTTLS obbligatorio.
  if (!host || !port || !user || parsed.data.security !== securityOf(port)) return null
  return { host, port, security: securityOf(port), user, password: parsed.data.password }
}

/** Prova il collegamento e legge le cartelle. Un account Microsoft si riconosce prima di collegarsi. */
export async function testLogin(source: MailSource, login: MailLogin): Promise<MailTestResult> {
  if (isMicrosoft(login.host) || isMicrosoft(login.user)) return { ok: false, code: 'microsoft' }
  let session
  try {
    session = await source.open(login)
  } catch (error) {
    return { ok: false, code: classify(error) }
  }
  try {
    const folders = await session.folders()
    return { ok: true, folders: folders.slice(0, 500) }
  } catch (error) {
    return { ok: false, code: classify(error) }
  } finally {
    await session.close().catch(() => {})
  }
}
