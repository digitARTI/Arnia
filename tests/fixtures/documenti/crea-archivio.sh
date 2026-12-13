#!/bin/sh
# Rifà l'archivio di prova della prova completa (e2e/documenti.spec.ts): una ventina di documenti italiani di casa,
# di testo, PDF, Word e una scansione senza testo. I file di testo stanno in git così come sono; questo script rifà
# solo quelli binari (PDF e Word), con gli strumenti del Mac: textutil, cupsfilter, sips, swift. Si lancia da qui.
#
# Il contratto (Word) dice «scadenza della locazione» e mai «affitto» né «finisce»: la domanda «quando finisce
# l'affitto?» lo trova solo per significato. La scansione (verbale-consegna-chiavi.pdf) non ha testo: si legge con l'OCR.
set -e
cd "$(dirname "$0")/archivio"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# Word, da HTML con textutil.
word() {
  printf '<html><head><meta charset="utf-8"></head><body>%s</body></html>' "$2" > "$TMP/w.html"
  textutil -convert docx -output "$1" "$TMP/w.html"
}

word contratto-locazione.docx '<h1>Contratto di locazione ad uso abitativo</h1>
<p>Tra la signora Giovanna Ferri, proprietaria, e il signor Luca Moretti, conduttore, si conviene quanto segue.</p>
<h2>Oggetto</h2>
<p>L’appartamento di via dei Tigli 12, a Bologna, terzo piano, con cantina.</p>
<h2>Durata e scadenza della locazione</h2>
<p>La locazione ha durata di quattro anni, dal 1 aprile 2023. La scadenza della locazione è fissata al 31 marzo 2027; il conduttore lascia libero l’appartamento entro quella data, salvo rinnovo scritto.</p>
<h2>Canone</h2>
<p>Il canone mensile è di 750 euro, da versare entro il giorno 5 di ogni mese con bonifico.</p>'

word lettera-banca.docx '<h1>Comunicazione della banca</h1>
<p>Gentile cliente, la informiamo che dal prossimo trimestre il costo di tenuta del conto corrente passa a 3 euro al mese.</p>
<p>Può consultare il foglio informativo aggiornato in filiale o nell’area riservata.</p>'

word curriculum-marta.docx '<h1>Marta Bianchi</h1>
<h2>Esperienze</h2>
<p>Dal 2019 bibliotecaria presso la biblioteca comunale di Imola: catalogazione, prestiti, laboratori di lettura per bambini.</p>
<h2>Lingue</h2>
<p>Italiano madrelingua, inglese buono, spagnolo scolastico.</p>'

# PDF con testo, da testo semplice con cupsfilter (il carattere di cambio pagina apre una pagina nuova).
pdf() {
  printf '%s\n' "$2" > "$TMP/p.txt"
  cupsfilter -m application/pdf "$TMP/p.txt" > "$1" 2>/dev/null
}

pdf bolletta-luce.pdf 'Bolletta dell’energia elettrica, periodo novembre e dicembre.
Consumo: 412 kWh. Importo da pagare: 128,40 euro.
Scadenza del pagamento: 15 gennaio. Il pagamento avviene con addebito sul conto.'

pdf verbale-assemblea-condominio.pdf "Verbale dell'assemblea del condominio di via dei Tigli 12.
Presenti 9 condòmini su 12. Si approva il preventivo per la tinteggiatura delle scale.
$(printf '\f')
Seconda pagina. Si decide di sostituire le lampadine dell'androne con lampade a basso consumo.
La prossima assemblea si terrà a maggio."

pdf polizza-auto.pdf 'Polizza di assicurazione dell’automobile, targa GA 123 BC.
Copertura: responsabilità civile, furto e incendio. Premio annuo: 540 euro.
In caso di incidente, compilare la constatazione amichevole e avvisare l’agenzia entro tre giorni.'

pdf garanzia-lavatrice.pdf 'Certificato di garanzia della lavatrice modello Onda 7.
La garanzia copre i difetti di fabbricazione per due anni dalla data di acquisto.
Conservare lo scontrino: senza di esso la riparazione è a pagamento.'

# La scansione: il verbale di consegna delle chiavi come immagine, poi un PDF senza testo (sips).
cat > "$TMP/img.swift" <<'S'
import AppKit
let out = CommandLine.arguments[1]
let lines = ["Verbale di consegna delle chiavi.", "Le chiavi dell'appartamento sono state", "consegnate al custode Mario Rossi", "il 3 aprile 2023."]
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1200, pixelsHigh: 420, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.white.setFill(); NSRect(x: 0, y: 0, width: 1200, height: 420).fill()
for (i, line) in lines.enumerated() {
  (line as NSString).draw(at: NSPoint(x: 40, y: 340 - i * 90), withAttributes: [.font: NSFont.systemFont(ofSize: 48), .foregroundColor: NSColor.black])
}
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
S
swiftc -o "$TMP/img" "$TMP/img.swift" 2>/dev/null
"$TMP/img" "$TMP/chiavi.png"
sips -s format pdf "$TMP/chiavi.png" --out verbale-consegna-chiavi.pdf >/dev/null
