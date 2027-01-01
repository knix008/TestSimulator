# Renders the template pictures (crates/docscore/assets/templates/src/*.svg) to PNG next to them
# (crates/docscore/assets/templates/*.png) with headless Edge. Run it after changing a picture;
# the PNGs are checked in, so building does not need it.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$srcDir = Join-Path $root 'crates\docscore\assets\templates\src'
$outDir = Join-Path $root 'crates\docscore\assets\templates'
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw 'Edge was not found' }
$profileDir = Join-Path $env:TEMP ('myomnidocs-pictures-' + [guid]::NewGuid().ToString('N'))
try {
  foreach ($svg in Get-ChildItem $srcDir -Filter *.svg) {
    $text = Get-Content $svg.FullName -Raw
    if ($text -notmatch 'width="(\d+)" height="(\d+)"') { throw "$($svg.Name): no width and height" }
    $w = $Matches[1]; $h = $Matches[2]
    $png = Join-Path $outDir ($svg.BaseName + '.png')
    $uri = ([Uri]$svg.FullName).AbsoluteUri
    $edgeArgs = @('--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', "--user-data-dir=$profileDir",
      '--default-background-color=00000000', "--window-size=$w,$h", "--screenshot=$png", $uri)
    Start-Process -FilePath $edge -ArgumentList $edgeArgs -Wait -WindowStyle Hidden
    if (-not (Test-Path $png)) { throw "$($svg.Name): no picture" }
    Write-Output ('{0,-16} {1,5} x {2,-5} {3,8:N0} bytes' -f $svg.BaseName, $w, $h, (Get-Item $png).Length)
  }
} finally {
  # Headless Edge leaves helper processes behind; end only the ones using this profile.
  Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" | Where-Object { $_.CommandLine -like "*$profileDir*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Remove-Item $profileDir -Recurse -Force -ErrorAction SilentlyContinue
}
