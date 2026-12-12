import { render, screen, within } from '@testing-library/react'
import axe from 'axe-core'
import { PromptDialog, ReviewDialog, StepDialog } from '../src/renderer/src/Dialog'
import { moduleAsk } from '../src/renderer/src/dialogs/ModuleHeader'
import { translator } from '../src/renderer/src/i18n'

const t = translator('it')
const noop = () => {}
/** La descrizione accessibile: i testi degli elementi che aria-describedby nomina. */
const described = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')

const review = (module: Parameters<typeof moduleAsk>[2], message = 'Va bene questo testo?') => {
  const ask = moduleAsk(t, 'it', module)
  return render(
    <ReviewDialog
      title={message || t('review.default')}
      message=""
      header={ask.header}
      description={ask.description}
      label={t('review.text.edit')}
      text="Una bozza"
      allowEdit
      keysText={t('review.keys')}
      yesText={t('review.yes')}
      noText={t('review.no')}
      stopText={t('review.stop')}
      onAnswer={noop}
    />,
  )
}
const clean = async (el: Element) =>
  expect((await axe.run(el, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })).violations).toEqual([])

describe('le finestre aperte da un modulo', () => {
  it('Approvazione: la domanda è il titolo, il modulo è la descrizione, una volta sola', async () => {
    review({ name: 'Controllo', type: 'approval' })
    const dialog = screen.getByRole('dialog', { name: 'Va bene questo testo?' })
    expect(described(dialog)).toBe('Da Controllo, Approvazione umana.')
    // Il nome si vede nell'intestazione ma lo screen reader lo sente solo nella descrizione.
    expect(within(dialog).getAllByText('Controllo').every((el) => el.closest('[aria-hidden="true"]'))).toBe(true)
    await clean(dialog)
  })

  it('Approvazione: un solo pulsante in miele, Ferma in rosso, ordine di Tab come prima', () => {
    review({ name: 'Controllo', type: 'approval' })
    const buttons = within(screen.getByRole('dialog')).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Approva', 'Rifiuta', "Ferma l'esecuzione"])
    expect(buttons.filter((b) => b.classList.contains('is-primary')).map((b) => b.textContent)).toEqual(['Approva'])
    expect(buttons[2].classList.contains('is-danger')).toBe(true)
  })

  it('Approvazione senza messaggio: il titolo è il testo di sempre', () => {
    review({ name: 'Controllo', type: 'approval' }, '')
    expect(screen.getByRole('dialog', { name: t('review.default') })).toBeTruthy()
  })

  it('un modulo dentro un progetto incluso dice anche dove sta', () => {
    review({ name: 'Controllo', type: 'approval', inside: 'Revisore' })
    expect(described(screen.getByRole('dialog'))).toBe('Da Controllo, Approvazione umana, in Revisore.')
  })

  it('un modulo con il nome del suo tipo dice la famiglia', () => {
    review({ name: 'Approvazione umana', type: 'approval' })
    expect(described(screen.getByRole('dialog'))).toBe('Da Approvazione umana, Decide la strada.')
  })

  it('Domanda: il titolo è la domanda, il campo è "La tua risposta"', async () => {
    const ask = moduleAsk(t, 'it', { name: 'Domanda', type: 'input' })
    render(
      <PromptDialog
        title="Di che cosa parliamo?"
        label={t('input.answer')}
        header={ask.header}
        description={ask.description}
        initial=""
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onSubmit={noop}
        onClose={noop}
      />,
    )
    const dialog = screen.getByRole('dialog', { name: 'Di che cosa parliamo?' })
    expect(within(dialog).getByRole('textbox', { name: 'La tua risposta' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Conferma' }).classList.contains('is-primary')).toBe(true)
    expect(described(dialog)).toBe('Da Domanda, Parte.')
    await clean(dialog)
  })

  it('Passo per passo: intestazione del modulo e Ferma in rosso', async () => {
    const ask = moduleAsk(t, 'it', { name: 'Bozza', type: 'model' })
    render(
      <StepDialog
        title={t('step.title', { name: 'Bozza' })}
        header={ask.header}
        description={ask.description}
        message="Sta per partire Bozza."
        received={[]}
        receivedTitle={t('step.receives')}
        keysText={t('step.keys')}
        goText={t('step.go')}
        allText={t('step.all')}
        stopText={t('review.stop')}
        onAnswer={noop}
      />,
    )
    const dialog = screen.getByRole('dialog')
    expect(described(dialog)).toBe('Da Bozza, Modello.')
    expect(within(dialog).getByRole('button', { name: "Ferma l'esecuzione" }).classList.contains('is-danger')).toBe(true)
    await clean(dialog)
  })
})
