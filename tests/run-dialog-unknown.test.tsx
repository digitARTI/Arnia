// Nella finestra del progetto, alla ripresa di un'esecuzione a mano, la domanda su un effetto di cui non si sa
// l'esito ha la sua finestra (Rifalla, Considerala fatta, Ferma), non un'Approvazione (docs/tappa-3-U.md, punto 11).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { runDialog } from '../src/renderer/src/dialogs/RunDialogs'
import { translator } from '../src/renderer/src/i18n'
import type { RunSession } from '../src/renderer/src/run/session'
import type { Project } from '../src/shared/project'

const project = { format: 'arnia.project', version: 1, id: 'p', name: 'P', description: '', modules: [], connections: [], permissions: {} } as unknown as Project

function shown(onChoice: (c: string) => void, stop = () => {}) {
  const session: RunSession = { controller: new AbortController(), resolveInput: null, resolveUnknown: (c) => onChoice(c), stop }
  const node = runDialog({
    t: translator('it'),
    lang: 'it',
    project,
    stepAsk: null,
    review: null,
    inputRequest: null,
    unknownAsk: { moduleId: 'agente', tool: 'write_file', server: null, args: { path: 'uscita.txt' }, turn: 1 },
    runRef: { current: session },
    nameOf: (id) => (id === 'agente' ? 'Agente scrittore' : id),
    setInputRequest: () => {},
  })
  render(node as ReactElement)
}

describe('effetto sconosciuto in un’esecuzione a mano', () => {
  it('dice modulo e strumento, mostra che cosa stava facendo, e il fuoco parte da Ferma', () => {
    shown(() => {})
    expect(screen.getByText(/Agente scrittore stava usando write_file/)).toBeTruthy()
    expect(screen.getByText(/uscita\.txt/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Ferma l’esecuzione/ }).hasAttribute('data-autofocus')).toBe(true)
  })

  it('Rifalla e Considerala fatta rispondono al motore; Ferma ferma anche l’esecuzione', async () => {
    const choices: string[] = []
    let stopped = 0
    shown((c) => choices.push(c), () => void stopped++)
    await userEvent.click(screen.getByRole('button', { name: /Rifalla/ }))
    await userEvent.click(screen.getByRole('button', { name: /Considerala fatta/ }))
    expect(stopped).toBe(0)
    await userEvent.click(screen.getByRole('button', { name: /Ferma l’esecuzione/ }))
    expect(choices).toEqual(['redo', 'done', 'stop'])
    expect(stopped).toBe(1)
  })
})
