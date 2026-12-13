# L'aiutante OCR di Arnia per Windows (src/documents/ocr.ts). PowerShell 5.1, già presente in Windows 10 e 11: niente
# da installare. Legge da stdin una richiesta JSON per riga e risponde con una riga JSON su stdout:
#   { "id", "file", "pages"?, "langs" } -> { "id", "pages": [{ "page", "text" }] }
#   oppure { "id", "error": "no-language" | "no-codec" | "unreadable" | "failed", "detail" }
# `no-codec`: una foto HEIC o HEIF senza il decodificatore del sistema (l'estensione «Estensioni immagini HEIF»).
# Usa Windows.Media.Ocr e Windows.Data.Pdf (le API WinRT del sistema). Niente rete. Su stdout va solo il protocollo;
# i messaggi per chi legge i log vanno su stderr.
# Si avvia con: powershell.exe -NoProfile -ExecutionPolicy Bypass -File arnia-ocr.ps1
$ErrorActionPreference = 'Stop'
# Niente barre di avanzamento: su stdout va solo il protocollo.
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version 2

$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
[Console]::InputEncoding = $utf8
$stdin = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), $utf8
$stdout = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$stdout.AutoFlush = $true
$stdout.NewLine = "`n"

function Write-Log([string] $message) { [Console]::Error.WriteLine("arnia-ocr: $message") }

# I tipi WinRT del sistema.
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

# Attendere le operazioni asincrone WinRT: AsTask di System.WindowsRuntimeSystemExtensions.
$asTaskOperation = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$asTaskAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
} | Select-Object -First 1

function Wait-Operation($operation, [Type] $type) {
  $task = $asTaskOperation.MakeGenericMethod($type).Invoke($null, @($operation))
  $null = $task.Wait(-1)
  return $task.Result
}

function Wait-Action($action) {
  $task = $asTaskAction.Invoke($null, @($action))
  $null = $task.Wait(-1)
}

class OcrFailure : System.Exception {
  [string] $Code
  OcrFailure([string] $code, [string] $detail) : base($detail) { $this.Code = $code }
}

function Get-Detail($exception) {
  while ($exception.InnerException) { $exception = $exception.InnerException }
  return $exception.Message
}

# Il motore per le lingue chieste: prima l'italiano (it-IT, poi it), poi le lingue del profilo dell'utente.
$engines = @{}
function Get-Engine([string[]] $langs) {
  $key = ($langs -join ',')
  if ($engines.ContainsKey($key)) { return $engines[$key] }
  $engine = $null
  $tags = New-Object System.Collections.Generic.List[string]
  foreach ($lang in $langs) {
    if (-not $tags.Contains($lang)) { $tags.Add($lang) }
    $base = ($lang -split '-')[0]
    if (-not $tags.Contains($base)) { $tags.Add($base) }
  }
  if (-not $tags.Contains('it')) { $tags.Insert(0, 'it') }
  foreach ($tag in $tags) {
    try {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($tag))
    } catch { $engine = $null }
    if ($engine) { break }
  }
  if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  if (-not $engine) { throw [OcrFailure]::new('no-language', 'nessuna lingua OCR installata') }
  Write-Log "lingua $($engine.RecognizerLanguage.LanguageTag)"
  $engines[$key] = $engine
  return $engine
}

# Decodifica un'immagine dentro i limiti di OcrEngine.MaxImageDimension, in Bgra8.
function Read-Bitmap($stream) {
  $decoder = Wait-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $max = [double] [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  $width = [double] $decoder.OrientedPixelWidth
  $height = [double] $decoder.OrientedPixelHeight
  $scale = [Math]::Min(1.0, $max / [Math]::Max($width, $height))
  $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
  if ($scale -lt 1.0) {
    $transform.ScaledWidth = [uint32] [Math]::Floor($decoder.PixelWidth * $scale)
    $transform.ScaledHeight = [uint32] [Math]::Floor($decoder.PixelHeight * $scale)
    $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
  }
  $operation = $decoder.GetSoftwareBitmapAsync(
    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
    [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
    $transform,
    [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
    [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)
  return Wait-Operation $operation ([Windows.Graphics.Imaging.SoftwareBitmap])
}

# Vero se Windows ha il decodificatore HEIF (l'estensione del Microsoft Store): senza, le foto HEIC non si leggono.
function Test-HeifDecoder {
  try {
    $heif = [Windows.Graphics.Imaging.BitmapDecoder]::HeifDecoderId
    foreach ($codec in [Windows.Graphics.Imaging.BitmapDecoder]::GetDecoderInformationEnumerator()) {
      if ($codec.CodecId -eq $heif) { return $true }
    }
  } catch { }
  return $false
}

function Read-Text($engine, $bitmap) {
  try {
    $result = Wait-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  } catch { throw [OcrFailure]::new('failed', (Get-Detail $_.Exception)) }
  return (@($result.Lines | ForEach-Object { $_.Text }) -join "`n")
}

function Open-File([string] $path) {
  try {
    return Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  } catch { throw [OcrFailure]::new('unreadable', (Get-Detail $_.Exception)) }
}

function Invoke-Request($request) {
  if (-not $request.file) { throw [OcrFailure]::new('failed', 'manca file') }
  $langs = @('it-IT', 'en-US')
  if ($request.PSObject.Properties['langs'] -and @($request.langs).Count -gt 0) { $langs = [string[]] @($request.langs) }
  $engine = Get-Engine $langs
  $file = Open-File ([string] $request.file)
  $pages = New-Object System.Collections.Generic.List[object]

  if ($request.PSObject.Properties['pages'] -and $null -ne $request.pages) {
    try {
      $document = Wait-Operation ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    } catch { throw [OcrFailure]::new('unreadable', (Get-Detail $_.Exception)) }
    foreach ($number in @($request.pages)) {
      $number = [int] $number
      if ($number -lt 1 -or $number -gt $document.PageCount) { throw [OcrFailure]::new('unreadable', "pagina $number assente") }
      $page = $document.GetPage([uint32] ($number - 1))
      $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      try {
        # page.Size è in DIP (1/96 di pollice): 300 dpi, ma mai oltre MaxImageDimension.
        $max = [double] [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
        $scale = 300.0 / 96.0
        $scale = [Math]::Min($scale, $max / [Math]::Max($page.Size.Width, $page.Size.Height))
        $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
        $options.DestinationWidth = [uint32] [Math]::Floor($page.Size.Width * $scale)
        $options.DestinationHeight = [uint32] [Math]::Floor($page.Size.Height * $scale)
        try {
          Wait-Action ($page.RenderToStreamAsync($stream, $options))
          $null = $stream.Seek(0)
          $bitmap = Read-Bitmap $stream
        } catch { throw [OcrFailure]::new('unreadable', (Get-Detail $_.Exception)) }
        $pages.Add([ordered] @{ page = $number; text = (Read-Text $engine $bitmap) })
        $bitmap.Dispose()
      } finally {
        $stream.Dispose()
        $page.Dispose()
      }
    }
    return , $pages.ToArray()
  }

  $heic = ([string] $request.file) -match '\.(heic|heif)$'
  if ($heic -and -not (Test-HeifDecoder)) { throw [OcrFailure]::new('no-codec', 'manca il decodificatore HEIF di Windows') }
  try {
    $stream = Wait-Operation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  } catch { throw [OcrFailure]::new('unreadable', (Get-Detail $_.Exception)) }
  try {
    try { $bitmap = Read-Bitmap $stream } catch {
      # Una HEIC che il decodificatore non apre (per esempio senza le estensioni HEVC): lo stesso motivo.
      if ($heic) { throw [OcrFailure]::new('no-codec', (Get-Detail $_.Exception)) }
      throw [OcrFailure]::new('unreadable', (Get-Detail $_.Exception))
    }
    $pages.Add([ordered] @{ page = $null; text = (Read-Text $engine $bitmap) })
    $bitmap.Dispose()
  } finally { $stream.Dispose() }
  return , $pages.ToArray()
}

function Send($response) {
  $stdout.WriteLine((ConvertTo-Json -InputObject $response -Compress -Depth 5))
}

Write-Log 'pronto'
while ($null -ne ($line = $stdin.ReadLine())) {
  if (-not $line.Trim()) { continue }
  try { $request = ConvertFrom-Json -InputObject $line } catch { Write-Log 'richiesta non valida'; continue }
  $id = $null
  if ($request.PSObject.Properties['id']) { $id = $request.id }
  try {
    $pages = Invoke-Request $request
    Send ([ordered] @{ id = $id; pages = @($pages) })
  } catch {
    $failure = $_.Exception
    while ($failure -and -not ($failure -is [OcrFailure]) -and $failure.InnerException) { $failure = $failure.InnerException }
    if ($failure -is [OcrFailure]) { Send ([ordered] @{ id = $id; error = $failure.Code; detail = $failure.Message }) }
    else { Send ([ordered] @{ id = $id; error = 'failed'; detail = (Get-Detail $_.Exception) }) }
  }
}
