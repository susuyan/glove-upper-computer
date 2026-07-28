$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PythonExecutable = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$WebIndex = Join-Path $ProjectRoot "web\dist\index.html"

if (-not (Test-Path -Path $PythonExecutable -PathType Leaf)) {
    Write-Error "Python environment not found at $PythonExecutable. Create it and install the project before starting the host."
    exit 1
}

if (-not (Test-Path -Path $WebIndex -PathType Leaf)) {
    Write-Error "Web build not found at $WebIndex. Run 'cd web; pnpm build' first."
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
$MachineName = [System.Net.Dns]::GetHostName()

Write-Host "Glove Upper Computer"
Write-Host "  Local: http://127.0.0.1:$GlovePort"
Write-Host "  LAN:   http://${MachineName}:$GlovePort"
Write-Host "  Bind:  ${GloveHost}:$GlovePort"
Write-Host "  Data:  $GloveDataDir"

Push-Location $ProjectRoot
try {
    & $PythonExecutable -m uvicorn backend.app:app --host $GloveHost --port $GlovePort
    $ExitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $ExitCode
