// Nelle tabelle del pannello le frecce su e giù portano allo stesso pulsante della riga vicina: chi usa la tastiera
// senza screen reader scorre le righe senza ripassare da ogni pulsante. Gli screen reader hanno già i loro comandi
// delle tabelle; qui non si cambia nulla di quello che leggono (niente griglia ARIA).
import type { KeyboardEvent } from 'react'

export function onTableKeyDown(event: KeyboardEvent<HTMLTableElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const target = event.target
  if (!(target instanceof HTMLElement) || target.tagName !== 'BUTTON') return
  const cell = target.closest('td, th')
  const row = target.closest('tr')
  if (!cell || !row) return
  const column = [...row.children].indexOf(cell)
  const index = [...cell.querySelectorAll('button')].indexOf(target as HTMLButtonElement)
  let next = event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
  while (next) {
    const buttons = next.children[column]?.querySelectorAll<HTMLButtonElement>('button')
    const button = buttons?.[Math.min(index, buttons.length - 1)]
    if (button) {
      event.preventDefault()
      button.focus()
      return
    }
    next = event.key === 'ArrowDown' ? next.nextElementSibling : next.previousElementSibling
  }
}
