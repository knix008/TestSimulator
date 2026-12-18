# Makes the reader test files with the real Office apps (Windows with Microsoft Office only):
#   crates/docscore/tests/fixtures/word.{docx,doc,rtf,odt}   ← Word, from the RTF sample MyOmniDocs writes
#   crates/docscore/tests/fixtures/excel.{xlsx,xls,ods}       ← Excel
#   crates/docscore/tests/fixtures/powerpoint.{pptx,ppt,odp}  ← PowerPoint
# Each app runs as its own hidden instance and quits; Office windows the user has open are not touched.
# The files are kept in git: tests do not need Office.
param([string]$Source = "")
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'crates\docscore\tests\fixtures'
New-Item -ItemType Directory -Force $out | Out-Null

function Invoke-Office([string]$Name, [scriptblock]$Body, [object[]]$Arguments) {
  $started = Get-Date
  $job = Start-Job -ScriptBlock $Body -ArgumentList $Arguments
  if (Wait-Job $job -Timeout 120) {
    Receive-Job $job
  } else {
    Write-Output "TIMEOUT $Name"
    Stop-Job $job
  }
  Remove-Job $job -Force
  # Automation instances (started with /automation by this script, never one the user opened)
  # can outlive Quit(): stop the ones started since this step began.
  $exe = @{ Word = 'WINWORD.EXE'; Excel = 'EXCEL.EXE'; PowerPoint = 'POWERPNT.EXE' }[$Name]
  Start-Sleep -Seconds 2
  Get-CimInstance Win32_Process -Filter "Name='$exe'" | Where-Object { $_.CommandLine -match '/automation' -and $_.CreationDate -ge $started } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# ── Word: the sample document (an RTF written by MyOmniDocs) saved in Word's own formats.
if ($Source -ne '') {
  Invoke-Office 'Word' {
    param($Source, $out)
    $word = New-Object -ComObject Word.Application
    $word.Visible = $false
    $word.DisplayAlerts = 0
    try {
      # Opened again for each format: after one Save As (.doc puts it in compatibility mode)
      # the next would ask a question no one sees.
      foreach ($f in @(@('word.docx', 16), @('word.doc', 0), @('word.rtf', 6), @('word.odt', 23))) {
        $doc = $word.Documents.Open($Source, $false, $true, $false)
        $doc.SaveAs2((Join-Path $out $f[0]), $f[1])
        $doc.Close($false)
        "Word: " + $f[0]
      }
    } finally { $word.Quit() }
  } @($Source, $out)
}

# ── Excel: two sheets with text, numbers, a date, a percentage, bold, a fill and a merge.
Invoke-Office 'Excel' {
  param($out)
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  try {
    $book = $excel.Workbooks.Add()
    $sheet = $book.Worksheets.Item(1)
    $sheet.Name = 'Sales'
    # One cell at a time: values taken out of a PowerShell array upset the COM binder.
    $cells = $sheet.Cells
    $cells.Item(1, 1).Value2 = 'Region'; $cells.Item(1, 2).Value2 = 'Quarter'; $cells.Item(1, 3).Value2 = 'Amount'; $cells.Item(1, 4).Value2 = 'Share'
    $cells.Item(2, 1).Value2 = 'North'; $cells.Item(2, 2).Value2 = 'Q1'; $cells.Item(2, 3).Value2 = 1200.5; $cells.Item(2, 4).Value2 = 0.25
    $cells.Item(3, 1).Value2 = [string][char]0xC11C + [char]0xC6B8; $cells.Item(3, 2).Value2 = 'Q1'; $cells.Item(3, 3).Value2 = 980; $cells.Item(3, 4).Value2 = 0.2
    $cells.Item(4, 1).Value2 = 'South'; $cells.Item(4, 2).Value2 = 'Q2'; $cells.Item(4, 3).Value2 = 2600; $cells.Item(4, 4).Value2 = 0.55
    $sheet.Range('A1:D1').Font.Bold = $true
    $sheet.Range('A1:D1').Interior.Color = 0xF2D9BD
    $sheet.Range('D2:D4').NumberFormat = '0%'
    $sheet.Range('C2:C4').NumberFormat = '#,##0.00'
    $sheet.Cells.Item(6, 1).Value2 = 'Total'
    $sheet.Cells.Item(6, 3).Formula = '=SUM(C2:C4)'
    $sheet.Range('A6:B6').Merge()
    $sheet.Cells.Item(7, 1).Value2 = 'Date'
    $sheet.Cells.Item(7, 3).Formula = '=DATE(2024,3,15)'
    $sheet.Cells.Item(7, 3).NumberFormat = 'yyyy-mm-dd'
    $second = $book.Worksheets.Add([Type]::Missing, $sheet)
    $second.Name = 'Notes'
    $second.Cells.Item(1, 1).Value2 = 'Second sheet'
    $book.SaveAs((Join-Path $out 'excel.xlsx'), 51); "Excel: excel.xlsx"
    $book.SaveAs((Join-Path $out 'excel.xls'), 56); "Excel: excel.xls"
    $book.SaveAs((Join-Path $out 'excel.ods'), 60); "Excel: excel.ods"
    $book.Close($false)
  } finally { $excel.Quit() }
} @($out)

# ── PowerPoint: a title slide, a bullet slide with notes, a table slide.
# PowerPoint runs one instance per user: when it is already open, it is used and left running.
$pptWasRunning = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)
Invoke-Office 'PowerPoint' {
  param($out, $wasRunning)
  $ppt = New-Object -ComObject PowerPoint.Application
  try {
    $pres = $ppt.Presentations.Add(0)
    $s1 = $pres.Slides.Add(1, 1)
    $s1.Shapes.Item(1).TextFrame.TextRange.Text = 'Deck Title'
    $s1.Shapes.Item(2).TextFrame.TextRange.Text = 'A subtitle line'
    $s2 = $pres.Slides.Add(2, 2)
    $s2.Shapes.Item(1).TextFrame.TextRange.Text = 'Agenda'
    $s2.Shapes.Item(2).TextFrame.TextRange.Text = "First point`rSecond point`r" + [string][char]0xD55C + [char]0xAE00 + ' point'
    $s2.Shapes.Item(2).TextFrame.TextRange.Paragraphs(2).IndentLevel = 2
    $s2.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = 'Speaker notes here'
    $s3 = $pres.Slides.Add(3, 11)
    $s3.Shapes.Item(1).TextFrame.TextRange.Text = 'Numbers'
    $table = $s3.Shapes.AddTable(2, 2, 60, 150, 400, 80).Table
    $table.Cell(1, 1).Shape.TextFrame.TextRange.Text = 'Name'
    $table.Cell(1, 2).Shape.TextFrame.TextRange.Text = 'Value'
    $table.Cell(2, 1).Shape.TextFrame.TextRange.Text = 'alpha'
    $table.Cell(2, 2).Shape.TextFrame.TextRange.Text = '42'
    $pres.SaveAs((Join-Path $out 'powerpoint.pptx'), 24); "PowerPoint: powerpoint.pptx"
    $pres.SaveAs((Join-Path $out 'powerpoint.ppt'), 1); "PowerPoint: powerpoint.ppt"
    $pres.SaveAs((Join-Path $out 'powerpoint.odp'), 35); "PowerPoint: powerpoint.odp"
    $pres.Close()
  } finally { if (-not $wasRunning) { $ppt.Quit() } }
} @($out, $pptWasRunning)
