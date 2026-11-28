param()
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:LOCALAPPDATA 'DaozaiAgentApprovals'
$service = Join-Path $data 'app\src\service.mjs'
if (-not (Test-Path $service)) { throw "Bridge is not installed: $service" }
& (Get-Command node -ErrorAction Stop).Source $service status
exit $LASTEXITCODE
