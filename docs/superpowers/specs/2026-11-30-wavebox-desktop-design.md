# Wavebox Desktop Design

## Intent

Ship the existing Wavebox music app as a Windows desktop application while keeping its React interface visually and functionally the same. The repository already has the React 18/Vite SPA, a Fastify API, SQLite storage, and a Rust `ytdlm` audio helper.

## Goals

- Reuse the existing React pages, styles, player, routing, and API contracts without redesigning the interface.
- Open the production `dist` frontend in an Electron window and start the existing Fastify service automatically.
- Bind the packaged API to loopback only and let the operating system assign an available port.
- Store SQLite data and downloaded audio under Electron's writable per-user data directory.
- Read optional provider/service settings from a per-user `.env` file without shipping secrets.
- Package the backend dependencies, the existing JavaScript `ytdlm` gateway, and FFmpeg so the installed app can run without a separately installed Node.js, Rust, or FFmpeg runtime.
- Keep the current web development and build commands working.

## Out of scope

- Redesigning React screens or changing music behavior.
- Porting the Fastify API to Rust or replacing Electron.
- macOS and Linux installers in this pass.
- Adding new music features.

## Approaches

1. **Electron with the existing React and Fastify app — selected by the user.** This preserves the current Node/React implementation and can package it with the Electron runtime. The tradeoff is a larger installer and rebuilding `better-sqlite3` for Electron.
2. **Tauri with the existing React UI.** This can produce a smaller native shell, but the current Fastify/SQLite Node service still needs a separately packaged runtime or a port, adding integration work and more ways for the service and UI to diverge.

## Design

- Add an Electron main process that starts the Fastify service as an Electron Node child process, waits for a readiness message containing the actual listening port, then creates the app window at that same origin. The Fastify service already serves `dist`, so packaged UI and API requests remain same-origin.
- In packaged mode, pass `HOST=127.0.0.1`, `PORT=0`, and absolute `DB_PATH`/`DOWNLOADS_DIR` values rooted in `app.getPath('userData')`. Add a child-process readiness and shutdown message to the existing server lifecycle. In development, load Vite for HMR and use a loopback-only server address compatible with the existing Vite proxy.
- Read `%APPDATA%/Wavebox/.env` as optional per-user configuration. The installer must not contain user provider credentials or service secrets.
- Keep `contextIsolation` enabled, `nodeIntegration` disabled, and avoid adding renderer privileges. The local service must not bind to a LAN-facing interface.
- Build a Windows NSIS installer. Package `dist`, `server` and its runtime dependencies, the existing JavaScript `ytdlm` gateway, and a pinned Windows x64 LGPL FFmpeg build as resources outside the ASAR archive where native modules and executables need direct filesystem access. Use the Node-API release of `better-sqlite3` to avoid an Electron-specific native rebuild. Include FFmpeg's license and matching source/build information; set `FFMPEG_PATH` to its bundled executable.
- Add desktop development/package scripts and a short README section. Leave existing `npm run dev`, web build, and API workflows intact.

## Acceptance

- The Electron development command opens the same React app with its existing API-backed music flows.
- The Windows installer launches without requiring a separate Node.js or Rust installation, stores writable data outside the install directory, and exits its API/ytdlm helper processes on close.
- Audio conversion is available from the bundled FFmpeg build; optional user configuration can be placed in the per-user `.env` file.
- Existing web commands and the current UI are unchanged.

## Builder decisions

- Use the project's current React/Vite frontend and Fastify API instead of creating a second UI.
- Target Windows first because this workspace is on Windows and no other packaging target was requested.
- Use Electron's embedded Node runtime for the local API and JavaScript ytdlm processes; no external Node/Rust installation or C++ toolchain is required.
