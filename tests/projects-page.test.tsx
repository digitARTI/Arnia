import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { serializeProject } from '../src/shared/project'
import { templates } from '../src/shared/templates'
import { translator } from '../src/renderer/src/i18n'
import { ProjectsPage } from '../src/renderer/src/pages/ProjectsPage'
import type { OpenedFile } from '../src/renderer/src/services'
import { emptyProject } from '../src/renderer/src/util'
import { fakeShellServices } from './fixtures/shell-services'

const t = translator('it')
const two = () => ({
  'prova.arnia.json': serializeProject(emptyProject('Prova')),
  'riassunto.arnia.json': serializeProject({ ...templates('it')[1].project, name: 'Riassunto email' }),
})

function setup(files: Record<string, string> = two(), extra = {}, initialAction?: 'new') {
  const fake = fakeShellServices({}, files, extra)
  const opened: { file: OpenedFile; startWith?: string }[] = []
  const announced: string[] = []
  render(
    <ProjectsPage
      t={t}
      lang="it"
      services={fake.services}
      announce={(text) => announced.push(text)}
      onOpen={(file, startWith) => opened.push({ file, startWith })}
      initialAction={initialAction}
    />,
  )
  return { ...fake, opened, announced }
}

describe('la pagina Progetti', () => {
  it('elenca i progetti in una tabella con i nomi delle colonne; frecce e Invio aprono', async () => {
    const user = userEvent.setup()
    const { opened } = setup()
    const table = await screen.findByRole('table', { name: 'Progetti' })
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Nome', 'Ultima modifica', 'Moduli'])
    const first = within(table).getByRole('button', { name: 'Riassunto email' })
    first.focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(within(table).getByRole('button', { name: 'Prova' }))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(opened.map((o) => JSON.parse(o.file.text ?? '{}').name)).toEqual(['Prova']))
  })

  it('Nuovo progetto chiede il nome e come partire; Vuoto lo crea con un id nuovo e lo apre', async () => {
    const user = userEvent.setup()
    const { opened, files } = setup()
    await user.click(await screen.findByRole('button', { name: 'Nuovo progetto' }))
    const name = screen.getByRole('textbox', { name: 'Nome del progetto' })
    expect((name as HTMLInputElement).value).toBe('Nuovo progetto')
    await user.clear(name)
    await user.type(name, 'Mio agente{Enter}')
    const how = screen.getByRole('dialog', { name: 'Come vuoi partire?' })
    expect(within(how).getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^Vuoto/),
      expect.stringMatching(/^Da un modello/),
      expect.stringMatching(/^Da una descrizione/),
    ])
    await user.keyboard('{Enter}')
    await waitFor(() => expect(opened).toHaveLength(1))
    const created = JSON.parse(files['mio-agente.arnia.json'])
    expect(created.name).toBe('Mio agente')
    expect(created.id).toMatch(/^p-/)
  })

  it('Da un modello usa il nome scritto e ricorda il modello', async () => {
    const user = userEvent.setup()
    const { files } = setup({}, {}, 'new')
    const name = await screen.findByRole('textbox', { name: 'Nome del progetto' })
    await user.clear(name)
    await user.type(name, 'Il mio riassunto{Enter}')
    await user.keyboard('{ArrowDown}{Enter}')
    const tpl = screen.getByRole('dialog', { name: 'Da quale template vuoi partire?' })
    await user.click(within(tpl).getByRole('option', { name: /^Riassunto di un testo/ }))
    await waitFor(() => expect(files['il-mio-riassunto.arnia.json']).toBeTruthy())
    expect(JSON.parse(files['il-mio-riassunto.arnia.json'])).toMatchObject({ name: 'Il mio riassunto', template: 'riassunto' })
  })

  it('Da una descrizione apre l’editor con la richiesta della descrizione', async () => {
    const user = userEvent.setup()
    const { opened } = setup({}, {}, 'new')
    await user.type(await screen.findByRole('textbox', { name: 'Nome del progetto' }), '{Enter}')
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await waitFor(() => expect(opened[0]?.startWith).toBe('describe'))
  })

  it('F2 rinomina, Canc chiede conferma e sposta nel cestino', async () => {
    const user = userEvent.setup()
    const { calls } = setup()
    const table = await screen.findByRole('table', { name: 'Progetti' })
    within(table).getByRole('button', { name: 'Prova' }).focus()
    await user.keyboard('{F2}')
    const field = screen.getByRole('textbox', { name: 'Nuovo nome' })
    await user.clear(field)
    await user.type(field, 'Prova bis{Enter}')
    await waitFor(() => expect(within(table).getByRole('button', { name: 'Prova bis' })).toBeTruthy())
    within(table).getByRole('button', { name: 'Prova bis' }).focus()
    await user.keyboard('{Delete}')
    const confirm = screen.getByRole('dialog', { name: 'Spostare «Prova bis» nel cestino?' })
    await user.click(within(confirm).getByRole('button', { name: 'Sposta nel cestino' }))
    await waitFor(() => expect(within(table).queryByRole('button', { name: 'Prova bis' })).toBeNull())
    expect(calls).toEqual(['rename prova.arnia.json Prova bis', 'trash prova-bis.arnia.json'])
  })

  it('se il cestino non riesce lo dice e il progetto resta', async () => {
    const user = userEvent.setup()
    const base = fakeShellServices({}, two())
    const { announced } = setup(two(), { projects: { ...base.projects, trash: async () => ({ ok: false }) } })
    const table = await screen.findByRole('table', { name: 'Progetti' })
    within(table).getByRole('button', { name: 'Prova' }).focus()
    await user.keyboard('{Delete}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sposta nel cestino' }))
    await waitFor(() => expect(announced).toContain('Non sono riuscito a spostare «Prova» nel cestino: il progetto è ancora qui. Puoi eliminarlo dal Finder o da Esplora file.'))
    expect(within(table).getByRole('button', { name: 'Prova' })).toBeTruthy()
  })

  it('se la cartella non si può scrivere lo dice, invece di non fare niente', async () => {
    const user = userEvent.setup()
    const base = fakeShellServices({}, two())
    const fail = async () => {
      throw new Error('EACCES')
    }
    const { announced, opened } = setup(two(), { projects: { ...base.projects, create: fail, duplicate: fail, rename: fail } })
    await user.click(await screen.findByRole('button', { name: 'Nuovo progetto' }))
    await user.keyboard('{Enter}{Enter}')
    const text = 'Non riesco a scrivere nella cartella dei progetti, /Arnia. Controlla i permessi, oppure scegli un’altra cartella nelle Impostazioni.'
    await waitFor(() => expect(announced).toContain(text))
    expect(opened).toEqual([])
    announced.length = 0
    await user.click(screen.getByRole('button', { name: 'Duplica' }))
    await waitFor(() => expect(announced).toContain(text))
  })

  it('la cartella mancante si dice, con la scelta di un’altra cartella', async () => {
    setup(two(), {
      projects: { ...fakeShellServices().projects, list: async () => ({ ok: false as const, code: 'missing' as const }) },
    })
    expect(await screen.findByText(/La cartella dei progetti non c’è più/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Scegli un’altra cartella' })).toBeTruthy()
  })

  it('una cartella vuota invita a cominciare; Apri l’esempio crea l’Assistente e lo apre', async () => {
    const user = userEvent.setup()
    const { files, opened } = setup({})
    await user.click(await screen.findByRole('button', { name: 'Apri l’esempio' }))
    await waitFor(() => expect(opened).toHaveLength(1))
    expect(Object.keys(files)).toEqual(['assistente.arnia.json'])
    expect(JSON.parse(files['assistente.arnia.json']).template).toBe('assistente')
    expect(JSON.parse(files['assistente.arnia.json']).id).toMatch(/^p-/)
  })

  it('i progetti copiati dai recenti si annunciano una volta', async () => {
    const fake = fakeShellServices({}, two())
    const { announced } = setup(two(), { projects: { ...fake.projects, list: async () => ({ ...(await fake.projects.list()), migrated: 3 }) } })
    await waitFor(() => expect(announced).toContain('Ho copiato qui 3 progetti che avevi aperto di recente.'))
  })
})
