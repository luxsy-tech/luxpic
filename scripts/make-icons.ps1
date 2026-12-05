# Erzeugt aus src-tauri/icons/icon.svg alle Icon-Dateien fuer LuxPic:
#   PNGs (diverse Groessen), icon.ico (Windows), icon.icns (macOS)
#
# Aufruf:  powershell -File scripts/make-icons.ps1
#          powershell -File scripts/make-icons.ps1 -MasterPng pfad\zu\icon.png
# Benoetigt: Microsoft Edge (nur beim Rendern der SVG), .NET System.Drawing.
# Ohne -MasterPng wird src-tauri/icons/icon.svg gerendert; mit -MasterPng
# wird dieses PNG verwendet (Ecken werden dann auf Rundquadrat beschnitten).
param(
  [string]$Svg = "",
  [string]$OutDir = "",
  [string]$MasterPng = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Svg) { $Svg = Join-Path $root "src-tauri\icons\icon.svg" }
if (-not $OutDir) { $OutDir = Join-Path $root "src-tauri\icons" }

# Standard-Quelle: icon-source.png (fertiges Artwork), sonst SVG rendern
if (-not $MasterPng) {
  $candidate = Join-Path $OutDir "icon-source.png"
  if (Test-Path $candidate) { $MasterPng = $candidate }
}

Add-Type -AssemblyName System.Drawing

if ($MasterPng) {
  # Fertiges PNG als Quelle: quadratisch zuschneiden und Ecken runden
  # (Rundquadrat-Radius wie Luxbox: 228/1024 ≈ 0,2227 der Kantenlaenge)
  $src = [System.Drawing.Bitmap]::FromFile($MasterPng)
  $w = $src.Width
  $h = $src.Height
  $side = [Math]::Min($w, $h)
  $cropRect = New-Object System.Drawing.Rectangle(([int](($w - $side) / 2)), ([int](($h - $side) / 2)), $side, $side)
  $sq = $src.Clone($cropRect, $src.PixelFormat)
  $src.Dispose()

  $radius = [int]($side * 0.2227)
  $d = $radius * 2
  $rounded = New-Object System.Drawing.Bitmap($side, $side)
  $g = [System.Drawing.Graphics]::FromImage($rounded)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($side - $d, 0, $d, $d, 270, 90)
  $path.AddArc($side - $d, $side - $d, $d, $d, 0, 90)
  $path.AddArc(0, $side - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $g.SetClip($path)
  $g.DrawImage($sq, 0, 0, $side, $side)
  $g.Dispose()
  $sq.Dispose()
  $script:masterBmp = $rounded
  Write-Host "Master-PNG uebernommen ($side x $side, Ecken gerundet)"
} else {
  $edge = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $edge) { throw "Microsoft Edge nicht gefunden (benoetigt zum Rendern der SVG)." }

  # SVG -> Master-PNG (1024x1024, transparente Ecken)
  $master = Join-Path $env:TEMP "luxpic-icon-master.png"
  $prof = Join-Path $env:TEMP "luxpic-edge-profile"
  if (Test-Path $master) { Remove-Item $master -Force }
  $svgUri = ([System.Uri]$Svg).AbsoluteUri
  $p = Start-Process -FilePath $edge -ArgumentList @(
    "--headless", "--disable-gpu", "--hide-scrollbars",
    "--user-data-dir=$prof",
    "--default-background-color=00000000",
    "--screenshot=$master",
    "--window-size=1024,1024",
    $svgUri
  ) -Wait -PassThru -NoNewWindow
  if (-not (Test-Path $master)) { throw "Rendering fehlgeschlagen (kein PNG erzeugt)." }
  Write-Host "Master gerendert: $master"
  $script:masterBmp = [System.Drawing.Bitmap]::FromFile($master)
}

function New-Resized([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.DrawImage($script:masterBmp, 0, 0, $size, $size)
  $g.Dispose()
  return $bmp
}

function Save-Png([System.Drawing.Bitmap]$bmp, [string]$name) {
  $path = Join-Path $OutDir $name
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "  $name"
}

# 2) PNG-Groessen
Write-Host "PNG-Dateien:"
$pngs = [ordered]@{
  "icon.png"              = 1024
  "32x32.png"             = 32
  "128x128.png"           = 128
  "128x128@2x.png"        = 256
  "StoreLogo.png"         = 50
  "Square30x30Logo.png"   = 30
  "Square44x44Logo.png"   = 44
  "Square71x71Logo.png"   = 71
  "Square89x89Logo.png"   = 89
  "Square107x107Logo.png" = 107
  "Square142x142Logo.png" = 142
  "Square150x150Logo.png" = 150
  "Square284x284Logo.png" = 284
  "Square310x310Logo.png" = 310
}
foreach ($name in $pngs.Keys) {
  Save-Png (New-Resized $pngs[$name]) $name
}

# Hilfsfunktion: BMP-DIB fuer ICO-Eintraege (16/32/48, kompatibel zu allen Windows-Versionen)
function Get-IcoDib([System.Drawing.Bitmap]$bmp, [int]$size) {
  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)
  $bw.Write([uint32]40)                 # biSize
  $bw.Write([int32]$size)               # biWidth
  $bw.Write([int32]($size * 2))         # biHeight (XOR + AND)
  $bw.Write([uint16]1)                  # biPlanes
  $bw.Write([uint16]32)                 # biBitCount
  $bw.Write([uint32]0)                  # biCompression = BI_RGB
  $bw.Write([uint32]($size * $size * 4))
  $bw.Write([int32]0); $bw.Write([int32]0)
  $bw.Write([uint32]0); $bw.Write([uint32]0)
  # Pixel, unten-nach-oben, BGRA
  for ($y = $size - 1; $y -ge 0; $y--) {
    for ($x = 0; $x -lt $size; $x++) {
      $c = $bmp.GetPixel($x, $y)
      $bw.Write([byte]$c.B)
      $bw.Write([byte]$c.G)
      $bw.Write([byte]$c.R)
      $bw.Write([byte]$c.A)
    }
  }
  # AND-Maske (0 = vollstaendig deckend), Zeilen auf 4 Byte aufgerundet
  $rowBytes = [int][math]::Ceiling($size / 32.0) * 4
  $bw.Write((New-Object byte[] ($rowBytes * $size)))
  $bw.Flush()
  $bytes = $ms.ToArray()
  $bw.Dispose(); $ms.Dispose()
  return , $bytes
}

# 3) icon.ico: DIB-Eintraege (16/32/48) + PNG-Eintrag (256)
Write-Host "icon.ico:"
$icoSizes = @(16, 32, 48, 256)
$icoBmps = @{}
$icoBlobs = @()
foreach ($s in $icoSizes) { $icoBmps[$s] = New-Resized $s }
foreach ($s in $icoSizes) {
  if ($s -eq 256) {
    $ms = New-Object System.IO.MemoryStream
    $icoBmps[$s].Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $icoBlobs += ,@{ size = 256; data = $ms.ToArray() }
    $ms.Dispose()
  } else {
    $icoBlobs += ,@{ size = $s; data = (Get-IcoDib $icoBmps[$s] $s) }
  }
}
$icoMs = New-Object System.IO.MemoryStream
$icoW = New-Object System.IO.BinaryWriter($icoMs)
$icoW.Write([uint16]0)                     # reserved
$icoW.Write([uint16]1)                     # type = icon
$icoW.Write([uint16]$icoBlobs.Count)
$offset = 6 + (16 * $icoBlobs.Count)
foreach ($e in $icoBlobs) {
  $dim = if ($e.size -eq 256) { 0 } else { [byte]$e.size }
  $icoW.Write([byte]$dim)                  # width
  $icoW.Write([byte]$dim)                  # height
  $icoW.Write([byte]0)                     # colors
  $icoW.Write([byte]0)                     # reserved
  $icoW.Write([uint16]1)                   # planes
  $icoW.Write([uint16]32)                  # bpp
  $icoW.Write([uint32]$e.data.Length)
  $icoW.Write([uint32]$offset)
  $offset += $e.data.Length
}
foreach ($e in $icoBlobs) { $icoW.Write($e.data) }
$icoW.Flush()
[IO.File]::WriteAllBytes((Join-Path $OutDir "icon.ico"), $icoMs.ToArray())
$icoW.Dispose(); $icoMs.Dispose()
foreach ($s in $icoSizes) { $icoBmps[$s].Dispose() }
Write-Host "  icon.ico"

# 4) icon.icns: PNG-Eintraege (Standardtypen fuer macOS)
Write-Host "icon.icns:"
$icnsMap = [ordered]@{
  "ic11" = 32    # 16@2x
  "ic12" = 64    # 32@2x
  "ic13" = 128   # 64@2x
  "ic14" = 256   # 128@2x
  "ic07" = 128
  "ic08" = 256
  "ic09" = 512
  "ic10" = 1024
}
$icnsParts = @()
foreach ($type in $icnsMap.Keys) {
  $bmp = New-Resized $icnsMap[$type]
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $icnsParts += ,@{ type = $type; data = $ms.ToArray() }
  $ms.Dispose(); $bmp.Dispose()
}
function Write-BE32([System.IO.BinaryWriter]$w, [uint32]$v) {
  $b = [BitConverter]::GetBytes($v)
  [Array]::Reverse($b)
  $w.Write($b)
}
$icnsMs = New-Object System.IO.MemoryStream
$icnsW = New-Object System.IO.BinaryWriter($icnsMs)
$total = [uint32]8
foreach ($part in $icnsParts) { $total += [uint32](8 + $part.data.Length) }
$icnsW.Write([Text.Encoding]::ASCII.GetBytes("icns"))
Write-BE32 $icnsW $total
foreach ($part in $icnsParts) {
  $icnsW.Write([Text.Encoding]::ASCII.GetBytes($part.type))
  Write-BE32 $icnsW ([uint32](8 + $part.data.Length))
  $icnsW.Write($part.data)
}
$icnsW.Flush()
[IO.File]::WriteAllBytes((Join-Path $OutDir "icon.icns"), $icnsMs.ToArray())
$icnsW.Dispose(); $icnsMs.Dispose()
Write-Host "  icon.icns"

$masterBmp.Dispose()
Write-Host "Fertig - alle Icons in $OutDir"
