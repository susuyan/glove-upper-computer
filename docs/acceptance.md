# Acceptance Record

Date: 2026-07-28  
Project revision before this record: `0aba8cb`  
Execution hosts: macOS 26.5.2 (25F84), Apple Silicon (`arm64`); Ubuntu 24.04 (`arm64`) in Docker Desktop's Linux VM

Status meanings:

- `Passed`: executed in the environment named by the row and observed to succeed.
- `Failed`: executed and observed to fail.
- `Not run`: not executed because the required operating system, hardware, tool, network peer, or duration was unavailable.

## Automated and host checks

| Check | Status | Evidence |
| --- | --- | --- |
| Backend regression suite | Passed | `.venv/bin/python -m pytest -v`: 39 passed, 0 failed, 1 third-party Starlette/httpx deprecation warning, Python 3.14.6. |
| Web regression suite | Passed | `cd web && pnpm test`: 25 files and 146 tests passed, 0 failed. |
| Production Web build | Passed | `cd web && pnpm build`: TypeScript and Vite completed successfully. Vite reported a non-fatal 1,029.26 kB JavaScript chunk-size warning. |
| Source extraction independence | Passed | Runtime scan of `backend`, `web/src`, and `scripts` found no source-repository path, dynamic source import, or excluded product dependency. The only broad scan match was README's explicit statement that PICO/URDF/MediaMTX/Rerun are excluded. |
| Locked frontend dependency scope | Passed | `pnpm list --depth 0` contained React, Three.js, Lucide, Vite, TypeScript, Vitest, Testing Library, jsdom, and type packages only. |
| Production bundle exclusion scan | Passed | Case-insensitive scan of `web/dist` found no `urdf`, `pico`, `rerun`, `mediamtx`, `tracking.frame`, source repository name, or source absolute path. |
| GLB extraction integrity | Passed | Source, `web/public`, and `web/dist` SHA-256: `3ced9cfa8ae70f1d5efc0c8a3242243290e369f766df7c7957212680e94f25d1`. |
| Brand asset integrity | Passed | `df-logo-white.png`: `fcedbfbd46fe59971007b4986d36597141becd425445386ad3f2c2108b3c300f`; `huawei-ke-logo-white.png`: `1e3035dc88778a11a941f50397c700b988530faf534488673075e015264d9d13`. Source, public, and dist copies matched byte-for-byte. |
| macOS production launcher | Passed | From external cwd `/tmp`, `scripts/start.sh` resolved the project root, used an isolated `GLOVE_DATA_DIR`, and bound to `127.0.0.1`. `sh -n scripts/start.sh` also passed. |
| Single-process production HTTP | Passed | Fresh host returned HTTP 200 for `/api/health`, `/api/devices`, `/`, the SPA navigation fallback, generated JS, GLB, and both logos. `/api/not-found` and `/missing.js` returned 404. |
| Production WebSocket endpoint | Passed | A fresh `websockets` client completed an `OPEN` handshake with `/ws/gloves` and closed normally. No live frame was expected without mapped glove hardware. |
| Launcher cleanup | Passed | Both fresh production-smoke processes were terminated and verified absent; ports 18791 and 18792 had no remaining listener. |
| README command/path consistency | Passed | Referenced virtual-environment, lockfile, build, model, and launcher paths exist. The documented macOS build/start/verification flow matches the commands exercised above. |
| `start.ps1` static review | Passed | Manual static inspection confirmed project-root resolution via `$PSScriptRoot`, prerequisite checks, environment overrides/defaults, quoted paths, location restoration, uvicorn invocation, and exit-code propagation. |
| `start.ps1` PowerShell parser/runtime | Not run | `pwsh` is unavailable on this host. Static inspection is not recorded as Windows execution. |
| `start.sh` shellcheck | Not run | `shellcheck` is unavailable on this host; POSIX shell syntax and runtime startup were exercised separately. |
| Ubuntu 24.04 clean install and backend suite | Passed | Fresh `ubuntu:24.04` container installed Python 3.12, created `.venv`, installed `.[dev]`, and passed 59 backend tests. |
| Ubuntu 24.04 Web install, tests, and build | Passed | Node 22.23.1 and pnpm 10.14.0 installed the frozen lockfile; 29 files / 165 tests passed and the production build completed with the known non-fatal chunk warning. |
| Ubuntu 24.04 production launcher smoke | Passed | From external cwd `/tmp`, `start.sh` served health, devices, root SPA, navigation fallback, GLB, and the expected missing-asset 404; a same-origin WebSocket handshake was accepted and the container exited without a remaining product process. |
| Ubuntu CI workflow configuration | Not run | `.github/workflows/ubuntu.yml` pins Ubuntu 24.04, Python 3.12, Node 22, and pnpm 10.14.0. Its YAML and exact launcher smoke block were validated locally, but no GitHub-hosted run exists because this repository has no remote. |

## Physical-host acceptance matrix

No tactile glove or CH340 glove adapter was attached. The serial enumeration returned only `/dev/cu.debug-console`, `/dev/cu.Bluetooth-Incoming-Port`, and `/dev/cu.OpenRunProbyShokz`; none was treated as glove hardware.

| Environment / item | Status | Evidence or reason |
| --- | --- | --- |
| macOS host and version | Passed | macOS 26.5.2 (25F84), `arm64`. |
| macOS Python version | Passed | Python 3.14.6; project requirement is Python 3.11 or newer. |
| Browser installation/version evidence | Passed | Google Chrome 150.0.7871.187 and Safari 26.5.2 were installed. This row records version discovery only. |
| Browser interactive UI walkthrough | Not run | No browser automation or manual operator walkthrough was performed during this acceptance run. HTTP and WebSocket behavior was exercised independently. |
| Glove serial paths | Not run | No glove/CH340 serial device was available. |
| Left cycle Hz | Not run | Real left glove unavailable. |
| Right cycle Hz | Not run | Real right glove unavailable. |
| CRC error delta over 10 minutes | Not run | Real glove stream unavailable. |
| Independent unplug/reconnect | Not run | Two real gloves/adapters unavailable. Automated lifecycle and independent-hand failure tests passed, but they do not replace physical unplug/reconnect acceptance. |
| Mapping persistence with real adapters | Not run | Real adapters unavailable. Automated atomic config round-trip tests passed, but physical identity/path persistence was not exercised. |
| Per-hand zero calibration | Not run | Real gloves unavailable. Automated 200/207/409 per-hand API contract tests passed, but physical calibration was not exercised. |
| Remote LAN access | Not run | No second LAN client was used. Loopback production access passed only. |
| 30-minute memory/responsiveness observation | Not run | Long-duration browser and hardware session was not executed. |
| Ubuntu 24.04 software and launcher acceptance | Passed | Clean arm64 container install, tests, build, external-cwd launcher, HTTP/SPA/static boundaries, and WebSocket handshake passed. |
| Linux glove/serial/udev acceptance | Not run | The Ubuntu container had no CH340 or tactile glove passthrough; serial permissions, `dialout`/udev behavior, physical reconnect, and frame-rate stability remain untested. |
| Windows launcher and hardware acceptance | Not run | Windows and PowerShell environments unavailable. |

## Remaining acceptance work

Before a hardware release, repeat the physical-host matrix on each supported operating system with two real gloves. Record stable device identities, both cycle rates, the ten-minute CRC delta, independent unplug/reconnect behavior, mapping after restart, per-hand calibration results, access from a second LAN device, and a 30-minute memory/responsiveness observation. Replace each `Not run` row only with evidence from the environment actually exercised.

## Post-review hardening addendum

The final review hardening pass adds browser-origin and optional Host allowlist enforcement, collision-safe serial identity resolution, disconnected-selector preservation, explicit stream diagnostics, mobile alignment close/focus behavior, and keyboard-accessible calibration matrices. The automated evidence and production probes for this addendum are recorded in `.superpowers/sdd/task-11-report.md`.

The remaining environment limits are: no real glove/CH340 hardware on Ubuntu or macOS, no Windows/PowerShell runtime, no remote LAN peer, no interactive browser walkthrough, and no 30-minute hardware session. Ubuntu software and launcher behavior is verified in a clean container; that does not replace physical Linux serial, permissions, or udev acceptance. Security probes validate the HTTP/WebSocket policy locally; they do not turn the unauthenticated trusted-LAN service into an internet-facing service.

Fresh post-review evidence: the backend suite passed 59 tests, the Web suite passed 165 tests across 29 files, and the production build completed with the known non-fatal chunk-size warning. A live Vite proxy check passed for health, mapping mutation, and WebSocket upgrade. Production probes confirmed that the safe default accepts localhost and numeric IP Hosts, rejects an attacker-controlled DNS Host for HTTP and WebSocket even with matching Origin/control header, and accepts an explicitly configured DNS Host without disabling numeric-IP access. Path-reuse identity conflicts, dynamic saved/current selector separation, explicit replacement selection, standalone-only calibration storage, swapped activity history, and keyboard-cell drawing have regression coverage. Source/bundle exclusion scans, extracted-asset hashes, shell syntax, diff whitespace, and listener cleanup also passed.
