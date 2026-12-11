// Ciò che le prove del pannello leggono fuori dall'albero accessibile: dove sta il fuoco e che cosa dicono
// le due regioni dell'annunciatore. Le regioni sono visivamente nascoste e non hanno un ruolo da interrogare.
export const fuoco = (): Element | null => document.activeElement
export const cortese = (): string => document.querySelector('[role="status"][data-channel="polite"]')?.textContent ?? ''
export const urgente = (): string => document.querySelector('[data-channel="urgent"]')?.textContent ?? ''
export const perSelettore = (selector: string): Element | null => document.querySelector(selector)
