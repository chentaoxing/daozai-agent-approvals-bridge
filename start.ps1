param()
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:LOCALAPPDATA 'DaozaiAgentApprovals'
$app = Join-Path $data 'app'
$main = Join-Path $app 'src\main.js'
$live = Join-Path $data 'live.json'
$stdout = Join-Path $data 'bridge.stdout.log'
$stderr = Join-Path $data 'bridge.stderr.log'
if (-not (Test-Path $main)) { throw "Bridge is not installed: $main" }
if (Test-Path $live) {
    $current = Get-Content -Raw -Encoding UTF8 $live | ConvertFrom-Json
    if ($current.pid -and (Get-Process -Id $current.pid -ErrorAction SilentlyContinue)) {
        Write-Output "Bridge already running: PID $($current.pid)"
        exit 0
    }
}
$node = (Get-Command node -ErrorAction Stop).Source
$process = Start-Process -FilePath $node -ArgumentList @("`"$main`"") -WorkingDirectory $app -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
for ($i = 0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 100
    if (Test-Path $live) {
        $started = Get-Content -Raw -Encoding UTF8 $live | ConvertFrom-Json
        if ($started.pid -eq $process.Id) {
            Write-Output "Bridge started: PID $($process.Id)"
            exit 0
        }
    }
    if ($process.HasExited) { break }
}
$detail = if (Test-Path $stderr) { Get-Content -Raw -Encoding UTF8 $stderr } else { '' }
throw "Bridge failed to start. $detail"
