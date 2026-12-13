#!/bin/sh
# Compila l'aiutante OCR del Mac (arnia-ocr.swift) come binario universale arm64 + x86_64 accanto a questo file.
# Minimo macOS 12, come Electron 45. Serve Xcode o i Command Line Tools (swiftc, lipo). Il binario non sta in git
# (.gitignore): lo rifanno `npm run prepacchetto:mac` e la prova tests/documents-ocr-mac.test.ts.
set -eu
cd "$(dirname "$0")"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for ARCH in arm64 x86_64; do
  swiftc -O -target "$ARCH-apple-macos12" -o "$TMP/arnia-ocr-$ARCH" arnia-ocr.swift
done
lipo -create -output arnia-ocr "$TMP/arnia-ocr-arm64" "$TMP/arnia-ocr-x86_64"
chmod +x arnia-ocr
lipo -info arnia-ocr
