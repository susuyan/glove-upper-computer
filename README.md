# Glove Upper Computer

A standalone, browser-based host for live visualization and setup of one or two tactile gloves. The application keeps the glove pressure view, device mapping, alignment controls, zero calibration, and branded header. It intentionally excludes recording and replay, PICO/VR, robot and URDF views, video/MediaMTX, Rerun, and other functionality from the source system.

## Architecture

The Python host owns the serial ports and serves the production Web application on one configurable TCP port. The browser uses same-origin endpoints:

- `GET /api/health` for host health
- `GET /api/devices` and `PUT /api/devices/mapping` for discovery and mapping
- `POST /api/calibration/zero` for zero calibration
- `WS /ws/gloves` for live binary glove frames
- `/` and `/assets/*` for the built single-page application

This is a live-only system. It does not persist or replay sensor frames. Host-side device mapping is stored under `GLOVE_DATA_DIR`; browser-local view and alignment preferences are stored in that browser's local storage.

## Install

Requirements are Python 3.11 or newer, Node.js 22.12 or newer, and pnpm 10.14.0.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
cd web
pnpm install --frozen-lockfile
pnpm build
cd ..
```

On Windows PowerShell, create and install the Python environment with:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
Set-Location web
pnpm install --frozen-lockfile
pnpm build
Set-Location ..
```

## Development

Run the API host and Vite in separate terminals:

```bash
.venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 18780 --reload
cd web
pnpm dev
```

Vite proxies `/api` and `/ws` to `127.0.0.1:18780`. Production frontend code uses only same-origin URLs.
The development WebSocket proxy rewrites its Origin to the backend target; mutating frontend requests also carry the non-simple `X-Glove-Control` header used by the host's browser-request guard.

## Production operation

Build the Web application before starting the host. On Linux or macOS:

```bash
cd web && pnpm build && cd ..
scripts/start.sh
```

On Windows PowerShell:

```powershell
Set-Location web; pnpm build; Set-Location ..
.\scripts\start.ps1
```

The default bind address is `0.0.0.0:18780`. Override the host, port, or data directory before launching:

```bash
GLOVE_HOST=127.0.0.1 GLOVE_PORT=18780 GLOVE_DATA_DIR=/path/to/data scripts/start.sh
```

```powershell
$env:GLOVE_HOST = "127.0.0.1"
$env:GLOVE_PORT = "18780"
$env:GLOVE_DATA_DIR = "C:\GloveData"
.\scripts\start.ps1
```

Without `GLOVE_DATA_DIR`, configuration is stored in `.glove-upper-computer/config.json` under the project directory.

To open the interface from another device on the same LAN, bind to `0.0.0.0` or a specific LAN interface and browse to `http://<host-lan-ip>:18780`. A loopback bind such as `127.0.0.1` is intentionally local-only and the launchers do not advertise a LAN URL for it. For wildcard binds, the launchers print a local URL and a LAN placeholder to replace with the host's numeric interface address. Allow inbound TCP port `18780` through the host firewall when necessary.

## Device setup and operation

Open **Devices / 设备** and assign a discovered serial device to the left or right hand. Save the mapping, then physically touch the glove and confirm that the matching side reacts in the live view. Swap the mapping if the wrong side reacts. A single mapped glove is supported; the missing hand remains disconnected while the available hand continues to stream and calibrate.

For zero calibration, put on the glove completely, open **Glove Calibrate / 手套校准**, and read the posture instructions before confirming. Keep the palm facing upward with the hand relaxed and flat on a table for the full ten-second UI countdown. The host reports success or failure independently for each mapped hand.

Two CH340 adapters often expose no stable serial number. If both devices lack serial numbers, moving them between USB ports can change their operating-system paths and may require remapping left and right.

Saved mappings keep their USB identity as well as their path. If an operating-system path is later reused by a device with conflicting serial, location, VID, or PID data, the host leaves the saved mapping unavailable instead of silently attaching the replacement. The setup panel keeps an identity snapshot while it is open, so discovery polling cannot silently change the draft; it shows the saved selector and the current same-path device separately and switches only when the operator explicitly selects the replacement. A legacy path-only selector may still follow the same path because it has no stable identity to contradict.

## Platform diagnostics

### Linux

Serial devices usually appear as `/dev/ttyUSB*` or `/dev/ttyACM*`. If discovery works but opening a port fails, add the operator to the distribution's serial-access group (commonly `dialout`) and sign out and back in. For managed installations, add a narrowly scoped udev rule using the adapter VID/PID and appropriate group permissions; do not make serial devices world-writable.

### macOS

Use the `/dev/cu.*` device rather than the matching `/dev/tty.*` entry for outbound serial connections. If no CH340 device appears, verify the cable, inspect System Information → USB, and check whether the macOS version needs a vendor driver. Reconnect the adapter after installing or approving a driver.

### Windows

Check Device Manager → Ports (COM & LPT) for the assigned `COM` port. If the adapter is absent or marked with an error, install or update the appropriate CH340 driver, reconnect it, and confirm that no other application has the port open. Device mapping may need to be repeated when Windows assigns a new COM number.

## Security boundary

The host has no authentication or TLS and controls local serial hardware. Treat it as a trusted-LAN tool: do not expose it directly to the public internet. Bind `GLOVE_HOST=127.0.0.1` for local-only use. For managed remote access, place it behind an authenticated TLS reverse proxy and restrict firewall access.

Browser control requests are guarded as follows:

- Every HTTP and WebSocket request first passes the Host policy below. WebSocket upgrades must then have the same Origin as the request Host, or an Origin explicitly listed in `GLOVE_ALLOWED_ORIGINS`.
- Mapping and calibration reject a cross-origin browser request unless it carries `X-Glove-Control: 1`. The standalone Web UI sends this non-simple header; an ordinary cross-origin form cannot. No CORS middleware is enabled, so an untrusted browser origin cannot complete the required preflight.
- Native tools and `curl` calls without an `Origin` header remain supported. This is intentional and is not authentication.

Set exact additional browser origins as a comma-separated list when a trusted reverse proxy or development origin needs them:

```bash
GLOVE_ALLOWED_ORIGINS=https://gloves.example.test,http://192.0.2.8:5173 scripts/start.sh
```

The default Host policy accepts IP literals (IPv4 or bracketed IPv6, with an optional port), `localhost`, and names below `.localhost`. It rejects other DNS hostnames, even when a malicious request supplies a matching Origin or `X-Glove-Control`. This keeps first-run numeric LAN access working without leaving the default vulnerable to DNS rebinding.

Use `GLOVE_ALLOWED_HOSTS` to add trusted DNS names used by a reverse proxy or managed LAN deployment:

```bash
GLOVE_ALLOWED_HOSTS=glove-host.local,gloves.example.test scripts/start.sh
```

`GLOVE_ALLOWED_HOSTS` is additive: the safe defaults above remain accepted. Values are exact hostnames or `*.example.test` wildcard patterns, without a scheme or port. A literal `*` explicitly accepts every Host and should only be used behind another trusted Host check. Include every reverse-proxy DNS name in use.

`GLOVE_ALLOWED_ORIGINS` only permits the browser security check; it does not enable CORS and does not add authentication. A reverse proxy should preserve the real `Origin` header and authenticate clients before forwarding HTTP and WebSocket traffic.

## Verification

The `Ubuntu` workflow in `.github/workflows/ubuntu.yml` is configured to verify Ubuntu 24.04 with Python 3.12, Node 22, and pnpm 10.14.0 whenever it runs after the repository is pushed. It covers dependency installation, backend and Web tests, the production build, `start.sh`, HTTP/SPA/static routing, and a same-origin WebSocket handshake. The workflow has not yet run on a GitHub-hosted x64 runner because this repository has no remote; the same software and launcher matrix passed locally in a clean Ubuntu 24.04 arm64 container. Neither environment replaces physical CH340/glove, `dialout`/udev, or long-duration hardware acceptance.

```bash
.venv/bin/python -m pytest -v
cd web
pnpm test
pnpm build
```
