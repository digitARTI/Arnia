// I segreti e i canali degli inneschi nel processo principale (docs/tappa-3-collegamenti-2.md): la chiave del
// webhook (W) e gli account di posta (E). Le chiavi in chiaro non vanno mai al motore: per il webhook solo
// l'impronta, per la posta la password solo per un'automazione consentita che usa quell'account o durante la prova
// chiesta dalla persona. Non dipende da Electron: ogni ingresso è trattato come non fidato.
import { z } from 'zod'
import { type MailAccountInfo, type MailTestResult, type SaveMailAccountResult } from '../../shared/mail'
import { usesAccount, type CredentialStore } from '../credentials'
import type { Grants } from '../grants'
import type { WebhookKeys } from '../webhook-keys'

export interface TriggerHandlerDeps {
  grants: Grants
  keys: WebhookKeys
  credentials: CredentialStore
  engine: {
    request(type: string, body: Record<string, unknown>, timeout?: number): Promise<unknown>
    send(type: string, body?: Record<string, unknown>): void
  }
}

const code = z.string().min(1).max(200).refine((value) => value !== '__proto__' && value !== 'constructor' && value !== 'prototype')
const saveInput = z.strictObject({
  id: z.string().min(1).max(64).optional(),
  kind: z.enum(['gmail', 'icloud', 'other']),
  address: z.string().max(320),
  password: z.string().max(1000).optional(),
  host: z.string().max(253).optional(),
  port: z.number().int().optional(),
})

/** La prova del collegamento aspetta al massimo un minuto (TLS, accesso, elenco delle cartelle). */
const MAIL_TEST_TIMEOUT = 60_000

export function createTriggerHandlers(deps: TriggerHandlerDeps) {
  const { grants, keys, credentials, engine } = deps

  /** Un'automazione webhook consentita dalla persona: solo per quella esistono chiave e impronta. */
  const isWebhook = (id: unknown): id is string => code.safeParse(id).success && grants.automation(id as string)?.trigger.kind === 'webhook'
  /** Un account che un'automazione consentita usa davvero (docs/tappa-3.md 2.7). */
  const usedByAllowed = (accountId: string) => grants.automationTriggers().some(([, trigger]) => usesAccount(trigger, accountId))

  return {
    /** La chiave del webhook, solo quando la persona chiede di vederla o copiarla. */
    'webhook:secret': (id: unknown): string | null => (isWebhook(id) ? keys.get(id) : null),

    /** Una chiave nuova: si salva cifrata, il motore riceve l'impronta e la vecchia smette di valere subito. */
    'webhook:renew': (id: unknown): string | null => {
      if (!isWebhook(id)) return null
      const key = keys.renew(id)
      const digest = key ? keys.digest(id) : null
      if (key && digest) engine.send('webhook.rekey', { automationId: id, digest })
      return key
    },

    'mail:accounts': (): MailAccountInfo[] => credentials.list(),

    /** La password arriva solo qui e non torna mai indietro. */
    'mail:save': (raw: unknown): SaveMailAccountResult => {
      const parsed = saveInput.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'bad-host' }
      return credentials.save(parsed.data)
    },

    /** La prova passa dal motore (2.5): la password esce dal principale solo per la durata della prova. */
    'mail:test': async (id: unknown): Promise<MailTestResult> => {
      if (!code.safeParse(id).success || !credentials.get(id as string)) return { ok: false, code: 'no-account' }
      credentials.beginTest(id as string)
      try {
        const reply = (await engine.request('mail.test', { accountId: id as string }, MAIL_TEST_TIMEOUT)) as MailTestResult
        return reply
      } catch {
        return { ok: false, code: 'other' }
      } finally {
        credentials.endTest(id as string)
      }
    },

    /** Le automazioni che usano l'account andranno in errore "account mancante" al giro dopo. */
    'mail:remove': (id: unknown): boolean => (code.safeParse(id).success ? credentials.remove(id as string) : false),

    /** L'indirizzo di un account, per la finestra di sistema dell'attivazione: mai il codice interno. */
    accountAddress: (id: string): string | null => credentials.get(id)?.address ?? null,

    /** Togliere un'automazione toglie anche la sua chiave. */
    forget: (id: string): void => keys.remove(id),

    /**
     * La risposta a `secret.get` per gli inneschi. `webhook-digest`: l'impronta, solo per un'automazione webhook
     * consentita. `imap`: l'account con la password, solo se un'automazione consentita lo usa o è in prova.
     * Il valore non va mai nel registro. Null per tutto il resto.
     */
    secret: (kind: string, of: string): string | null => {
      if (kind === 'webhook-digest') return isWebhook(of) ? keys.digest(of) : null
      if (kind === 'imap') return credentials.secretFor(of, usedByAllowed)
      return null
    },
  }
}

export type TriggerHandlers = ReturnType<typeof createTriggerHandlers>
