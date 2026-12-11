# PocketVault

Self-hosted, Dockerized web emulator for **Game Boy (GB)**, **Game Boy Color (GBC)**, and **Game Boy Advance (GBA)** designed for desktop browsers, tablets (including iPadOS Safari PWA), phones, and Google TV / Android TV boxes (including Onn 4K Pro).

## Key Features
- **Libretro WASM Core (`mgba_libretro`)** served strictly same-origin (`/cores/mgba_libretro.{js,wasm}`) behind a clean `EmulatorBridge` interface.
- **Pluggable System Registry** (`shared/systems.config.ts`) — only actively enabled systems appear in the UI, zero placeholders.
- **Strictly Read-Only ROMs (`/roms:ro`)** — recursive scanner supporting `.gb`, `.gbc`, `.gba`, and `.zip` archives (central-directory inspection without writing to disk) served strictly by opaque UUID.
- **In-Memory ROM Mod Patching** — upload `.ips`, `.bps`, `.ups`, or `.xdelta` patches per game with CRC32/Adler32 validation and isolated save namespaces (`<game_id>__<mod_id_or_vanilla>`).
- **Live Cheats Menu** — auto-matched cheats, Libretro `.cht` import, and custom GameShark/Action Replay/CodeBreaker/Game Genie codes toggleable live mid-game without restarting.
- **Family Profiles & Cross-Device Saves** — Netflix-style profile picker with optional 4-digit PIN, Kid-Lock mode, atomic server writes, PNG save-state thumbnails, custom slot labels, ZIP backup export, plus optional Local (`IndexedDB`) and Hybrid storage modes.
- **Full Controller Browsing & Google TV / Onn 4K Pro Mode** — browse profiles, game libraries, filters, game sheets, saves, cheats, and settings using any plugged-in/Bluetooth gamepad or Google TV D-Pad remote, with automatic TV detection, overscan-safe 10-foot UI, safe `L3+R3` / `Hold Select+Start` / `Remote Back` pause menu triggers, and automatic touch-control hiding.
- **Clean Grouped In-Game Menus & Customization** — uncluttered mobile portrait top bar with grouped Game, Controls, and Display/Audio menus, draggable/resizable touch layout editor saved per profile & device class, LCD pixel grid / GBA color correction / DMG palette filters, integer scaling, fast-forward (2×/3×/4×), rewind buffer, and per-profile button remapping.
- **Cloudflare Access Zero Trust** — RS256 JWKS verification of `Cf-Access-Jwt-Assertion` / `CF_Authorization`, plus `AUTH_MODE=dev` for local LAN testing.

## Quick Start (Local Development)
```bash
npm install
npm run install:all
AUTH_MODE=dev ROMS_DIR=/path/to/roms npm run dev
```

## Production Docker Deployment
1. Mount your NAS/SMB ROM share read-only on the Docker host (e.g. `/mnt/roms`):
   ```text
   //<NAS-IP>/ROMs  /mnt/roms  cifs  credentials=/root/.smbcredentials,ro,iocharset=utf8,vers=3.0,_netdev  0  0
   ```
2. Configure environment variables (`CF_TEAM_DOMAIN`, `CF_AUD_TAG`, `ADMIN_EMAILS`, `HOST_ROMS_PATH`) and start:
   ```bash
   docker compose up -d --build
   ```
3. See `nginx.conf.example` if running behind an Nginx reverse proxy alongside `cloudflared`.
