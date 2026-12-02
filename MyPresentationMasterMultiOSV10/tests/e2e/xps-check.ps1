param([string]$Xps, [string]$OutDir)
# package limits: opens an exported .xps with Windows' own XPS reader (WPF System.Windows.Xps), walks
# every FixedPage (counts Glyphs / Path / ImageBrush and reads the Glyphs text through the embedded
# fonts) and renders each page to PNG. Prints one JSON line. Run with powershell -STA. Only reads the
# given file and writes PNGs to OutDir.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName PresentationCore, PresentationFramework, ReachFramework, WindowsBase
$res = @{ ok = $false; pages = @() }
try {
  $doc = New-Object System.Windows.Xps.Packaging.XpsDocument($Xps, [System.IO.FileAccess]::Read)
  $seq = $doc.GetFixedDocumentSequence()
  $pag = $seq.DocumentPaginator
  $pag.ComputePageCount()
  for ($i = 0; $i -lt $pag.PageCount; $i++) {
    $dp = $pag.GetPage($i)
    $fp = $dp.Visual
    $glyphs = 0; $paths = 0; $brushes = 0; $text = ''
    $walk = $null
    $walk = {
      param($v)
      $n = [System.Windows.Media.VisualTreeHelper]::GetChildrenCount($v)
      for ($c = 0; $c -lt $n; $c++) {
        $k = [System.Windows.Media.VisualTreeHelper]::GetChild($v, $c)
        if ($k -is [System.Windows.Documents.Glyphs]) {
          $script:glyphs++
          $run = $k.ToGlyphRun()
          if ($run) { $script:text += (-join $run.Characters) + ' ' }
        } elseif ($k -is [System.Windows.Shapes.Path]) {
          $script:paths++
          if ($k.Fill -is [System.Windows.Media.ImageBrush]) { $script:brushes++ }
        }
        & $walk $k
      }
    }
    $script:glyphs = 0; $script:paths = 0; $script:brushes = 0; $script:text = ''
    $fp.Measure($dp.Size); $fp.Arrange((New-Object System.Windows.Rect($dp.Size))); $fp.UpdateLayout()
    & $walk $fp
    $w = [int]$dp.Size.Width; $h = [int]$dp.Size.Height
    $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
    $rtb.Render($fp)
    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $png = Join-Path $OutDir ("page{0}.png" -f ($i + 1))
    $fs = [System.IO.File]::Create($png); $enc.Save($fs); $fs.Close()
    $res.pages += @{ glyphs = $script:glyphs; paths = $script:paths; imageBrushes = $script:brushes; text = $script:text.Trim(); png = $png; w = $w; h = $h }
  }
  $doc.Close()
  $res.ok = $true
} catch { $res.error = $_.Exception.ToString() }
$res | ConvertTo-Json -Depth 5 -Compress
