$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PythonExecutable = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$WebIndex = Join-Path $ProjectRoot "web\dist\index.html"
$GloveModel = Join-Path $ProjectRoot "web\dist\real_man_hand.glb"

if (-not (Test-Path -Path $PythonExecutable -PathType Leaf)) {
    Write-Error "Python environment not found at $PythonExecutable. Create it and install the project before starting the host."
    exit 1
}

if (-not (Test-Path -Path $WebIndex -PathType Leaf)) {
    Write-Error "Web build not found at $WebIndex. Run 'cd web; pnpm build' first."
    exit 1
}

if (-not (Test-Path -Path $GloveModel -PathType Leaf)) {
    Write-Error "Glove model not found at $GloveModel. Run 'cd web; pnpm build' first."
    exit 1
}

$GloveHost = if ($env:GLOVE_HOST) { $env:GLOVE_HOST } else { "0.0.0.0" }
$GlovePort = if ($env:GLOVE_PORT) { $env:GLOVE_PORT } else { "18780" }
$GloveDataDir = if ($env:GLOVE_DATA_DIR) {
    $env:GLOVE_DATA_DIR
} else {
    Join-Path $ProjectRoot ".glove-upper-computer"
}

$env:GLOVE_HOST = $GloveHost
$env:GLOVE_PORT = $GlovePort
$env:GLOVE_DATA_DIR = $GloveDataDir
Write-Host "Glove Upper Computer"
Write-Host "  Bind:  ${GloveHost}:$GlovePort"
Write-Host "  Data:  $GloveDataDir"
if ($GloveHost -eq "0.0.0.0") {
    Write-Host "  Local: http://127.0.0.1:$GlovePort"
    Write-Host "  LAN:   http://<host-lan-ip>:$GlovePort"
} elseif ($GloveHost -eq "::") {
    Write-Host "  Local: http://[::1]:$GlovePort"
    Write-Host "  LAN:   http://[<host-ipv6>]:$GlovePort"
} else {
    $UrlHost = if ($GloveHost.Contains(":")) { "[$GloveHost]" } else { $GloveHost }
    Write-Host "  Access: http://${UrlHost}:$GlovePort"
}

Push-Location $ProjectRoot
try {
    & $PythonExecutable -m uvicorn backend.app:app --host $GloveHost --port $GlovePort
    $ExitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $ExitCode
