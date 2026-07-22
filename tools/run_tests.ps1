# ============================================================================
#  run_tests.ps1 - rebuild, verify reproducibility, run every test (Windows)
#
#      powershell -ExecutionPolicy Bypass -File tools\run_tests.ps1
#      pwsh tools/run_tests.ps1
#
#  NOTE: this file is deliberately ASCII-only, unlike the rest of the repo.
#  Windows PowerShell 5.1 reads a BOM-less UTF-8 file as the system code page
#  (cp932 on Japanese Windows). Mangled multi-byte literals can emit stray
#  quote bytes and break the parser before the script ever runs. Keeping this
#  file ASCII makes it parse no matter how the host guesses the encoding.
#  Do not add Japanese text here; edit run_tests.sh instead.
#
#  Same gates as run_tests.sh. jsdom is installed into a scratch directory and
#  resolved through NODE_PATH, so no node_modules ever lands in the repo.
# ============================================================================
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')      # repository root

$scratch = if ($env:PW_TEST_DIR) { $env:PW_TEST_DIR } else { Join-Path $env:TEMP 'pw-test' }
$script:failed = 0

function Step($m) { Write-Host "`n== $m ==" -ForegroundColor White }
function Ok($m)   { Write-Host "  OK   $m" -ForegroundColor Green }
function Ng($m)   { Write-Host "  NG   $m" -ForegroundColor Red; $script:failed++ }
function Skip($m) { Write-Host "  --   $m" }
function Md5($p)  { (Get-FileHash $p -Algorithm MD5).Hash.ToLower() }
function CrCount($p) { [regex]::Matches([System.IO.File]::ReadAllText($p), "`r").Count }

# --- locate a real Python ---------------------------------------------------
# On Windows "python3" is usually the Microsoft Store app-execution alias stub,
# which prints a notice and exits non-zero instead of running Python. Probe by
# actually importing yaml rather than trusting the name.
function Find-Python {
    foreach ($c in @('python', 'python3')) {
        if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { continue }
        & $c -c 'import yaml' 2>$null
        if ($LASTEXITCODE -eq 0) { return , @($c) }
    }
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3 -c 'import yaml' 2>$null
        if ($LASTEXITCODE -eq 0) { return , @('py', '-3') }
    }
    return $null
}

Step 'prerequisites'
$PY = Find-Python
if ($PY) { Ok "python: $($PY -join ' ') (PyYAML present)" }
else { Ng 'no Python with PyYAML found (pip install pyyaml)'; exit 1 }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Ng 'node not found'; exit 1 }
Ok "node: $(node --version)"

New-Item -ItemType Directory -Force $scratch | Out-Null
if (-not (Test-Path (Join-Path $scratch 'node_modules\jsdom'))) {
    Write-Host "  installing jsdom into $scratch ..."
    Push-Location $scratch; npm i jsdom --silent 2>&1 | Out-Null; Pop-Location
}
if (Test-Path (Join-Path $scratch 'node_modules\jsdom')) { Ok "jsdom (isolated in $scratch)" }
else { Ng 'could not install jsdom'; exit 1 }
$env:NODE_PATH = Join-Path $scratch 'node_modules'

# Call Python. Kept as explicit splatting rather than a wrapper function:
# a simple function would try to bind "-o" as a parameter name and fail.
$pyExe = $PY[0]
$pyPre = @(); if ($PY.Count -gt 1) { $pyPre = $PY[1..($PY.Count - 1)] }

Step 'rebuild and reproducibility'
Get-ChildItem design\scenario-*.yaml | ForEach-Object {
    $id = $_.BaseName -replace '^scenario-', ''
    $out = "$id-gen.html"
    if (-not (Test-Path $out)) { Skip "design/$($_.Name) is not a build input, skipping"; return }
    $before = Md5 $out
    $bargs = $pyPre + @('tools/build_scenario.py', "design/scenario-$id.yaml", '-o', $out)
    & $pyExe @bargs | Out-Null
    if ($LASTEXITCODE -ne 0) { Ng "$out : build failed"; return }
    $after = Md5 $out
    if ($before -eq $after) { Ok "$out  md5 unchanged  ($before)" }
    else { Ng "$out  md5 CHANGED  $before -> $after" }
    $cr = CrCount $out
    if ($cr -eq 0) { Ok "$out  LF only" } else { Ng "$out  $cr CR bytes present" }
}

Step 'syntax'
node --check tools/engine.js 2>$null
if ($LASTEXITCODE -eq 0) { Ok 'tools/engine.js' } else { Ng 'tools/engine.js' }
Get-ChildItem *-gen.html | ForEach-Object {
    $tmp = Join-Path $env:TEMP '_inline.js'
    $s = [System.IO.File]::ReadAllText($_.FullName)
    $body = $s.Substring($s.IndexOf('<script>') + 8)
    $body = $body.Substring(0, $body.LastIndexOf('</script>'))
    [System.IO.File]::WriteAllText($tmp, $body)
    node --check $tmp 2>$null
    if ($LASTEXITCODE -eq 0) { Ok "$($_.Name) inline script" } else { Ng "$($_.Name) inline script" }
}

function Run($title, $needle, $cmdArgs) {
    $out = & node @cmdArgs 2>&1 | Out-String
    $hit = ($out -split "`n") | Where-Object { $_ -match [regex]::Escape($needle) } | Select-Object -Last 1
    if ($hit) { Ok "$title  ->  $($hit.Trim())" }
    else {
        Ng $title
        ($out -split "`n") | Where-Object { $_ -match 'FAIL|Error' } |
            Select-Object -First 12 | ForEach-Object { Write-Host "       $_" }
    }
}

Step 'structure (all scenarios)'
$gen = @(Get-ChildItem *-gen.html | ForEach-Object { $_.Name })
if ($gen.Count) { Run 'reachability / connectivity / determinism' 'STRUCTURE OK' (@('tools/test_structure.js') + $gen) }

Step 'per-scenario'
if (Test-Path stacks-gen.html) { Run 'stacks-gen (engine spec)' 'ALL PASS' @('tools/test_engine.js', 'stacks-gen.html') }
if (Test-Path foghorn-gen.html) { Run 'foghorn-gen (balance regression)' 'BALANCE OK' @('tools/test_balance.js', 'foghorn-gen.html') }

Step 'frozen handwritten'
if ((Test-Path tools\test_stacks.js) -and (Test-Path stacks.html)) {
    Run 'stacks.html' 'ALL PASS' @('tools/test_stacks.js', 'stacks.html')
}

Write-Host ''
if ($script:failed -eq 0) { Write-Host 'ALL GATES PASSED' -ForegroundColor Green }
else { Write-Host "$($script:failed) GATE(S) FAILED" -ForegroundColor Red; exit 1 }
