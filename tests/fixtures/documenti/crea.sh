#!/bin/sh
# Rifà le prove dei documenti (solo Mac: textutil, cupsfilter, sips, swift). Si lancia da questa cartella.
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d)
FRASE="Il contratto di locazione scade a marzo 2027."

# Word: due paragrafi.
cat > "$TMP/c.html" <<H
<html><head><meta charset="utf-8"></head><body><p>$FRASE</p><p>Il canone mensile è di 700 euro.</p></body></html>
H
textutil -convert docx -output contratto.docx "$TMP/c.html"

# PDF con testo: due pagine (il carattere di cambio pagina forza la seconda).
printf '%s\nIl canone mensile e di 700 euro.\n\f\nSeconda pagina: la caparra e di due mensilita.\n' "$FRASE" > "$TMP/c.txt"
cupsfilter -m application/pdf "$TMP/c.txt" > contratto.pdf 2>/dev/null

# La stessa frase come immagine, con Swift e AppKit.
cat > "$TMP/img.swift" <<S
import AppKit
let out = CommandLine.arguments[1]
let text = "$FRASE" as NSString
let size = NSSize(width: 900, height: 160)
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 900, pixelsHigh: 160, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.white.setFill(); NSRect(origin: .zero, size: size).fill()
text.draw(at: NSPoint(x: 30, y: 55), withAttributes: [.font: NSFont.systemFont(ofSize: 40), .foregroundColor: NSColor.black])
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
S
swiftc -o "$TMP/img" "$TMP/img.swift" 2>/dev/null
"$TMP/img" foto.png
sips -s format pdf foto.png --out scansione.pdf >/dev/null
# La stessa immagine come foto del telefono (HEIC).
sips -s format heic foto.png --out foto.heic >/dev/null

# PDF protetto con password, con PDFKit.
cat > "$TMP/prot.swift" <<S
import PDFKit
let d = PDFDocument(url: URL(fileURLWithPath: "contratto.pdf"))!
_ = d.write(to: URL(fileURLWithPath: "protetto.pdf"), withOptions: [.userPasswordOption: "prova", .ownerPasswordOption: "prova"])
S
swiftc -o "$TMP/prot" "$TMP/prot.swift" 2>/dev/null
"$TMP/prot"

# PDF rovinato: i primi 300 byte.
head -c 300 contratto.pdf > rovinato.pdf
rm -rf "$TMP"
