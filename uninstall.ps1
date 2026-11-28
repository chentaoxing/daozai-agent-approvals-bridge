param(
    [string[]]$Harness = @()
)
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:LOCALAPPDATA 'DaozaiAgentApprovals'
$app = Join-Path $data 'app'
$live = Join-Path $data 'live.json'
$node = (Get-Command node -ErrorAction Stop).Source

if (Test-Path $live) {
    $current = Get-Content -Raw -Encoding UTF8 $live | ConvertFrom-Json
    if ($current.pid) {
        $process = Get-Process -Id $current.pid -ErrorAction SilentlyContinue
        if ($process) {
            $command = (Get-CimInstance Win32_Process -Filter "ProcessId = $($current.pid)").CommandLine
            if ($command -notlike '*DaozaiAgentApprovals*') { throw "Refusing to stop unrelated PID $($current.pid)." }
            Stop-Process -Id $current.pid
            $process.WaitForExit(10000) | Out-Null
        }
    }
}

if (Test-Path $app) {
    $removeArgs = @((Join-Path $app 'src/service.mjs'), 'remove')
    if ($Harness.Count) { $removeArgs += $Harness }
    & $node $removeArgs
    if ($LASTEXITCODE -ne 0) { throw 'Could not remove Harness adapters.' }
}

Remove-Item -LiteralPath $app -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $live -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $data 'bridge.pid') -Force -ErrorAction SilentlyContinue
Write-Output "Bridge uninstalled. Audit data retained in: $data"
Write-Output 'The Approval Center plugin can be disabled from Daozai Settings -> Plugins.'
