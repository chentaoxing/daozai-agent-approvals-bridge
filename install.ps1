param(
    [string[]]$Harness = @()
)
$ErrorActionPreference = 'Stop'

$node = (Get-Command node -ErrorAction Stop).Source
$nodeVersion = (& $node --version).TrimStart('v')
$nodeMajor = [int]($nodeVersion -split '\.')[0]
if ($nodeMajor -lt 20) { throw "Node.js 20 or newer is required. Detected $nodeVersion." }

$data = Join-Path $env:LOCALAPPDATA 'DaozaiAgentApprovals'
$app = Join-Path $data 'app'
$live = Join-Path $data 'live.json'
$source = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = $PSScriptRoot

if ($source -eq $app) {
    $appParent = Split-Path -Parent $app
    if ($repo -eq $appParent) { throw 'Run install.ps1 from the source checkout, not from the installed app directory.' }
}

function Stop-Bridge {
    if (-not (Test-Path $live)) { return }
    $current = Get-Content -Raw -Encoding UTF8 $live | ConvertFrom-Json
    if (-not $current.pid) { return }
    $process = Get-Process -Id $current.pid -ErrorAction SilentlyContinue
    if (-not $process) { return }
    $command = (Get-CimInstance Win32_Process -Filter "ProcessId = $($current.pid)").CommandLine
    if ($command -notlike '*DaozaiAgentApprovals*') { throw "Refusing to stop unrelated PID $($current.pid)." }
    Stop-Process -Id $current.pid
    $process.WaitForExit(10000) | Out-Null
}

New-Item -ItemType Directory -Force -Path $data | Out-Null
Stop-Bridge

if (Test-Path $app) { Remove-Item -LiteralPath $app -Recurse -Force }
New-Item -ItemType Directory -Force -Path $app | Out-Null
Copy-Item -LiteralPath (Join-Path $repo 'package.json') -Destination $app
foreach ($directory in @('src', 'codex', 'zcode', 'qoder', 'dsh-package')) {
    Copy-Item -Path (Join-Path $repo $directory) -Destination $app -Recurse
}

$installArgs = @((Join-Path $app 'src/service.mjs'), 'install')
if ($Harness.Count) { $installArgs += $Harness }
& $node $installArgs
if ($LASTEXITCODE -ne 0) { throw 'Harness adapter installation failed.' }

& (Join-Path $repo 'start.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Bridge service failed to start.' }

$paths = & $node (Join-Path $app 'src/service.mjs') status
if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 2) { throw 'Bridge status check failed.' }
Write-Output $paths
Write-Output ''
Write-Output 'Bridge installed.'
Write-Output '1. In Daozai Settings -> Plugins, install and enable Approval Center.'
Write-Output "2. Open Plugin details -> Authorize data source and select: $data\\approvals.json"
Write-Output '3. Fully restart ZCode after hook installation. Qoder hooks take effect immediately.'
