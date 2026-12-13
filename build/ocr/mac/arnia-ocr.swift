// L'aiutante OCR di Arnia per il Mac (src/documents/ocr.ts). Legge da stdin una richiesta JSON per riga e risponde
// con una riga JSON su stdout, subito: { "id", "file", "pages"?, "langs" } -> { "id", "pages": [{ "page", "text" }] }
// oppure { "id", "error": "no-language" | "unreadable" | "failed", "detail" }.
// Usa Vision (VNRecognizeTextRequest, .accurate) e PDFKit per disegnare le pagine dei PDF a 300 dpi. Niente rete.
// Su stdout va solo il protocollo; i messaggi per chi legge i log vanno su stderr.
// Si compila con build/ocr/mac/compila.sh.
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

struct Failure: Error {
    let code: String
    let detail: String
}

let defaultLangs = ["it-IT", "en-US"]
let dpi: CGFloat = 300
// Limiti della pagina disegnata: oltre si legge a meno di 300 dpi invece di rinunciare (una pagina enorme a 300 dpi
// chiederebbe gigabyte di memoria).
let maxSide: CGFloat = 10_000
let maxPixels: CGFloat = 100_000_000

func log(_ message: String) {
    FileHandle.standardError.write(("arnia-ocr: " + message + "\n").data(using: .utf8)!)
}

func send(_ object: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: object, options: []) else { return }
    data.append(0x0A)
    FileHandle.standardOutput.write(data)
}

/// Le lingue chieste che Vision sa riconoscere; se non ne resta nessuna, `no-language`.
func languages(_ wanted: [String]) throws -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    let supported = (try? request.supportedRecognitionLanguages()) ?? []
    let usable = wanted.filter { lang in supported.contains { $0.lowercased() == lang.lowercased() } }
    if usable.isEmpty {
        throw Failure(code: "no-language", detail: "lingue non disponibili: \(wanted.joined(separator: ", "))")
    }
    return usable
}

func recognize(_ image: CGImage, _ langs: [String]) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = langs
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    do {
        try handler.perform([request])
    } catch {
        throw Failure(code: "failed", detail: error.localizedDescription)
    }
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    return lines.joined(separator: "\n")
}

/// Disegna una pagina PDF a 300 dpi su fondo bianco, tenendo conto della rotazione; una pagina molto grande si
/// rimpicciolisce finché il lato lungo sta in 10000 pixel e il totale in 100 milioni.
func render(_ page: PDFPage) throws -> CGImage {
    let box = page.bounds(for: .mediaBox)
    let rotated = page.rotation % 180 != 0
    let points = CGSize(width: rotated ? box.height : box.width, height: rotated ? box.width : box.height)
    var scale = dpi / 72
    if points.width > 0, points.height > 0 {
        scale = min(scale, maxSide / max(points.width, points.height))
        scale = min(scale, (maxPixels / (points.width * points.height)).squareRoot())
    }
    let width = min(Int(maxSide), Int((points.width * scale).rounded(.down)))
    let height = min(Int(maxSide), Int((points.height * scale).rounded(.down)))
    guard width > 0, height > 0,
          let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { throw Failure(code: "unreadable", detail: "pagina non disegnabile") }
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: context)
    guard let image = context.makeImage() else { throw Failure(code: "failed", detail: "immagine non creata") }
    return image
}

func handle(_ request: [String: Any]) throws -> [[String: Any]] {
    guard let file = request["file"] as? String else { throw Failure(code: "failed", detail: "manca file") }
    let langs = try languages((request["langs"] as? [String]).flatMap { $0.isEmpty ? nil : $0 } ?? defaultLangs)
    let url = URL(fileURLWithPath: file)
    if let pages = request["pages"] as? [Int] {
        guard let document = PDFDocument(url: url) else {
            throw Failure(code: "unreadable", detail: "PDF non leggibile")
        }
        if document.isLocked { throw Failure(code: "unreadable", detail: "PDF protetto") }
        return try pages.map { number in
            guard number >= 1, number <= document.pageCount, let page = document.page(at: number - 1) else {
                throw Failure(code: "unreadable", detail: "pagina \(number) assente")
            }
            let text = try autoreleasepool { try recognize(try render(page), langs) }
            return ["page": number, "text": text]
        }
    }
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
    else { throw Failure(code: "unreadable", detail: "immagine non leggibile") }
    return [["page": NSNull(), "text": try recognize(image, langs)]]
}

setvbuf(stdout, nil, _IONBF, 0)
log("pronto")
while let line = readLine(strippingNewline: true) {
    if line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
    guard let data = line.data(using: .utf8),
          let request = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
        log("richiesta non valida")
        continue
    }
    let id = request["id"] ?? NSNull()
    autoreleasepool {
        do {
            send(["id": id, "pages": try handle(request)])
        } catch let failure as Failure {
            send(["id": id, "error": failure.code, "detail": failure.detail])
        } catch {
            send(["id": id, "error": "failed", "detail": error.localizedDescription])
        }
    }
}
