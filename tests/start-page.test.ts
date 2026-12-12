import { startPage } from '../src/renderer/src/start-page'

const base = { onboarded: true, hasDraft: false, lastProjectOpens: false, forceEditor: false }

describe('la pagina all’avvio', () => {
  it('la prima volta accoglie con la configurazione guidata', () => {
    expect(startPage({ ...base, onboarded: false, lastProjectOpens: true })).toBe('welcome')
  })
  it('una bozza da recuperare vince anche sulla configurazione guidata: non si perde', () => {
    expect(startPage({ ...base, onboarded: false, hasDraft: true })).toBe('editor')
  })
  it('una bozza da recuperare apre l’editor', () => {
    expect(startPage({ ...base, hasDraft: true })).toBe('editor')
  })
  it('altrimenti riapre l’ultimo progetto, se c’è ancora', () => {
    expect(startPage({ ...base, lastProjectOpens: true })).toBe('editor')
  })
  it('senza progetto da riaprire mostra i progetti', () => {
    expect(startPage(base)).toBe('projects')
  })
  it('nelle prove si può partire sempre dall’editor', () => {
    expect(startPage({ ...base, onboarded: false, forceEditor: true })).toBe('editor')
  })
})
