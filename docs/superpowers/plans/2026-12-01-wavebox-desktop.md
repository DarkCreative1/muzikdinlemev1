# Wavebox Desktop Implementation Plan

## File map

- `electron/main.cjs` — Electron main process, local API child lifecycle, secure window setup, and dev/packaged URL selection.
- `server/src/config.js` and `server/src/server.js` — allow a desktop-only ephemeral API port, read the user config path, publish readiness to the Electron parent, and accept a graceful shutdown request.
- `server/src/rustYtdlmGateway.js` — let desktop mode start the repository's JavaScript ytdlm gateway through Electron's Node runtime; preserve Rust binary selection for web deployments.
- `package.json` / `package-lock.json` — Electron, builder, rebuild tooling, and desktop commands.
- `electron-builder.yml` — Windows NSIS target and external resources (`dist`, Fastify source/dependencies, `ytdlm.exe`, and FFmpeg runtime/license materials).
- `scripts/prepare-desktop-resources.mjs` — validate the Node-API SQLite dependency, pin and verify the FFmpeg package, and prepare inputs for the installer without native compilation.
- `.gitignore` — ignore desktop staging and installer outputs.
- `README.md` — Windows desktop setup, development, packaging, and per-user configuration instructions.

## Task 1: Add the Electron main process and backend handshake

Implement `electron/main.cjs` with a single-instance lock, a BrowserWindow using sandboxing, context isolation, and disabled Node integration. Start the existing Fastify entry point as a child through Electron's Node runtime (`ELECTRON_RUN_AS_NODE=1`). In packaged and development modes, point the backend at the repository's JavaScript ytdlm gateway and use the Electron runtime for that helper. In packaged mode, set `HOST=127.0.0.1`, `PORT=0`, user-data `DB_PATH`/`DOWNLOADS_DIR`, `WAVEBOX_ENV_FILE`, and `FFMPEG_PATH`; wait for a readiness message before loading the Fastify-served `dist` origin. In development, use the Vite URL and loopback-only Fastify host compatible with the Vite proxy. On window/app shutdown, send the service a graceful-stop message and wait briefly before terminating it.

## Task 2: Add the service lifecycle and user-data configuration

Change `server/src/config.js` to accept port `0` only when desktop mode is enabled and load `WAVEBOX_ENV_FILE` while retaining the existing `server/.env` default for web development. Change `server/src/server.js` to send `{ type: 'ready', port }` after binding and handle `{ type: 'shutdown' }` by using the existing cleanup path. Keep the current web `HOST`, `PORT`, database, download, and dotenv defaults unchanged.

## Task 3: Prepare and package desktop resources

Add Electron `45.5.0`, electron-builder `26.18.0`, and `wait-on` `9.5.1` as development tools. Upgrade the backend to `better-sqlite3` `13.2.0` for Node-API compatibility, and add the Windows commands `desktop:dev`, `desktop:build`, and `desktop:dist`. Build the React `dist` and prepare the pinned FFmpeg 9.1-6 Windows x64 LGPL shared build with its SHA-256 checksum, runtime DLLs, license, exact FFmpeg source commit, and build script source. Package the repository's JavaScript ytdlm gateway instead of compiling the Rust binary. Configure `electron-builder` to place executable/native resources outside ASAR and produce an NSIS installer. Fail clearly if a required resource is missing. Add only staging and release output paths to `.gitignore`.

## Task 4: Document use and build

Add README instructions for the desktop development command and installer command, the writable data location, optional `%APPDATA%/Wavebox/.env`, bundled FFmpeg attribution/source details, and the web commands that continue to work.

## Verification

- Run `npm run build` to confirm the existing React frontend still builds.
- Run `npm run desktop:build` and `npm run desktop:dist` to confirm resource preparation and Windows packaging.
- Launch the packaged app once to confirm the main window opens, API readiness succeeds, and closing the app exits the API and Rust helper.
- Do not add or run automated tests for this task.

## Constraints

- Preserve the current React interface and music behavior.
- Keep the packaged HTTP service bound to loopback and store writable state under Electron's per-user directory.
- Do not put provider secrets in the installer.
- Target Windows x64 in this pass.
