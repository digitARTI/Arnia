// La cella esagonale: lo stesso segno nella Libreria, nella Struttura e nel telaino.
// È solo un disegno: chi usa lo screen reader sente il nome del tipo, mai la forma.
import { pollenOf } from './pollen'

export function Hex(props: { type: string; size?: 'small' | 'large' }) {
  return <span className={`hex hex-${props.size ?? 'small'}`} data-pollen={pollenOf(props.type)} aria-hidden="true" />
}

/** Il marchio di Arnia: una cella del favo con un'ape che ci entra. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 40 44" width="34" height="38" aria-hidden="true" focusable="false">
      <path className="mark-cell" d="M20 2 L37 11.5 V32.5 L20 42 L3 32.5 V11.5 Z" />
      <path className="mark-comb" d="M20 10 L29.5 15.3 V27.7 L20 33 L10.5 27.7 V15.3 Z" />
      <g className="mark-bee" transform="translate(21 21) rotate(-25)">
        <ellipse className="mark-wing" cx="-2" cy="-6" rx="4.2" ry="2.6" transform="rotate(-30 -2 -6)" />
        <ellipse className="mark-wing" cx="3" cy="-6" rx="4.2" ry="2.6" transform="rotate(30 3 -6)" />
        <ellipse className="mark-body" cx="0" cy="0" rx="7" ry="4.4" />
        <path className="mark-stripe" d="M-2.6 -4.2 V4.2 M1.6 -4.3 V4.3" />
      </g>
    </svg>
  )
}
