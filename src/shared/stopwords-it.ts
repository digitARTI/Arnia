// Parole vuote italiane: non aiutano a trovare un documento, quindi la ricerca per parole le ignora.
export const STOPWORDS_IT: ReadonlySet<string> = new Set(
  (
    'a d di ad al allo alla alle ai agli all anche avere ha hai hanno abbiamo avete ho aveva avevano avuto ' +
    'c che chi ci cio ciò come con contro cosa cui da dal dallo dalla dalle dai dagli dall dei del dello della delle degli dell ' +
    'dentro dove e ed era erano essere è fa fra fino fosse gli ha già i il in infatti io l la le lei lo loro lui ma me mi mia mie miei ' +
    'mio ne negli nei nel nella nelle nello nell no noi non nostra nostre nostri nostro o ogni oltre per perché perche percio però pero ' +
    'piu più poi può pur quale quali qual quando quanto quanta quante quanti quella quelle quelli quello quel quest questa queste questi questo ' +
    'se sei sembra senza si sia siamo siete sono sopra sotto sta stai stanno sto su sua sue suoi suo sul sull sulla sulle sullo sui sugli ' +
    'ti tra tu tua tue tuoi tuo tutti tutto tutta tutte un una uno vi voi vostra vostre vostri vostro ' +
    'dire fare dice fatto sapere dimmi mostrami cerca trova parla dimmelo ' +
    'ecco già ancora allora quindi dunque mentre però dopo prima durante verso presso secondo sulla ' +
    'sarà sara sarebbe stato stata stati state essa esse essi esso ' +
    'the of and to'
  )
    .split(/\s+/)
    .filter(Boolean),
)
