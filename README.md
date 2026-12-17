<div align="center">

# Wavebox

### Music in Motion

**An open-source, self-hostable music discovery and playback platform built with React, Fastify, Rust, and Electron.**

Discover music, organize your library, manage playlists, and enjoy a unified listening experience across supported devices.

[![License](https://img.shields.io/badge/License-GPL--3.0-blue?style=for-the-badge)](LICENSE)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Rust-Media_Engine-000000?style=for-the-badge&logo=rust)](https://www.rust-lang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)

![GitHub Stars](https://img.shields.io/github/stars/DarkCreative1/muzikdinlemev1)
![GitHub Forks](https://img.shields.io/github/forks/DarkCreative1/muzikdinlemev1)
![GitHub Issues](https://img.shields.io/github/issues/DarkCreative1/muzikdinlemev1)
![Last Commit](https://img.shields.io/github/last-commit/DarkCreative1/muzikdinlemev1)
![Repository Size](https://img.shields.io/github/repo-size/DarkCreative1/muzikdinlemev1)

[Features](#features) · [Getting Started](#getting-started) · [Architecture](#architecture) · [API](#api-reference) · [Contributing](#contributing)

</div>

---

## Overview

Wavebox is a full-stack music discovery and playback platform designed around a modern user interface, modular backend services, and reusable media infrastructure.

The project combines a React single-page application, a Fastify REST API, SQLite persistence, a Rust-powered media engine, and an Electron desktop application within a unified codebase.

Wavebox aims to provide an extensible foundation for developers interested in music applications, media infrastructure, recommendation systems, and self-hosted software.

The current application interface is primarily available in Turkish.

## Features

### Music Discovery

- Unified music search across supported providers
- Trending tracks and featured collections
- Artist, album, playlist, and track pages
- Track-based radio and recommendations
- Spotify track-link resolution
- Synchronized and unsynchronized lyrics support

### Playback Experience

- Global audio player
- Playback queue management
- Drag-and-drop queue reordering
- Keyboard-accessible queue controls
- Shuffle and repeat modes
- Volume and playback speed controls
- Sleep timer
- Media Session API integration
- Session-based playback restoration
- HTTP Range-supported audio delivery

### Personal Library

- User authentication
- Favorite tracks
- Custom playlists
- Playlist management
- Listening history
- Online device presence
- Persistent account data

### User Interface

- Responsive desktop and mobile layouts
- Light, dark, and system themes
- Bento-style dashboard
- Full-screen mobile player
- Mobile bottom navigation
- Lazy-loaded routes
- Loading skeletons
- Accessible dialogs and keyboard navigation

### Backend Infrastructure

- Fastify REST API
- SQLite database persistence
- Rust-powered media gateway
- Concurrent media processing queue
- Configurable caching
- Route-specific rate limiting
- Request validation
- Security headers
- API performance metrics
- Optional Cloudflare D1 and R2 integrations

## Supported Platforms

| Platform | Availability |
|---|---|
| Web | Responsive browser application |
| Windows | Electron desktop application |
| Linux | Self-hosted web and API deployment |
| Mobile Web | Responsive mobile interface |
| Native Mobile | Shared API integration support |
| TV Clients | Device presence API support |

Native mobile and TV client support refers to API compatibility and does not imply that complete native applications are distributed in this repository.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 18, React Router 7 |
| Styling | Tailwind CSS 4 |
| Build System | Vite 6 |
| Desktop | Electron |
| Backend | Node.js 24, Fastify 5 |
| Database | SQLite, better-sqlite3 |
| Media Engine | Rust, ytdlm |
| Audio Processing | FFmpeg |
| Cloud Integration | Cloudflare D1, Cloudflare R2 |
| Icons | Lucide |
| Testing | Node.js test runner, custom regression suites |

## Architecture

Wavebox uses a modular architecture that separates the user interface, application services, media processing, and persistent storage.

```mermaid
flowchart TD
    A[Web Client] --> D[Fastify REST API]
    B[Electron Desktop Client] --> D
    C[Compatible External Clients] --> D

    D --> E[Authentication]
    D --> F[Music Discovery]
    D --> G[Library and Playlists]
    D --> H[Media Processing]
    D --> I[Recommendation Services]

    E --> J[(SQLite)]
    G --> J
    I --> J

    H --> K[ytdlm Media Gateway]
    K --> L[Supported Media Providers]
    H --> M[Local Media Cache]

    D -. Optional .-> N[Cloudflare D1]
    H -. Optional .-> O[Cloudflare R2]
```

The desktop application can run a local API service, while external clients can connect to a shared Wavebox server.

## Media Engine

Wavebox integrates a media processing engine based on the ytdlm project.

The media infrastructure supports:

- Media metadata resolution
- Asynchronous processing
- HTTP gateway integration
- Concurrent processing
- Configurable caching
- Media delivery
- External gateway configuration

The standalone Rust project is maintained separately:

**[ytdlm-rust](https://github.com/DarkCreative1/ytdlm-rust)**

The bundled `ytdlm-rust/` directory retains its own applicable license and attribution notices.

## Getting Started

### Prerequisites

- [Node.js 24](https://nodejs.org/) — compatible with the project's declared Node.js version
- npm 10 or later
- [Git](https://git-scm.com/)
- [Rust and Cargo](https://rustup.rs/) 1.89 or later for the Rust media engine
- [FFmpeg](https://ffmpeg.org/) for applicable media processing operations

### Clone the Repository

```bash
git clone https://github.com/DarkCreative1/muzikdinlemev1.git
cd muzikdinlemev1
```

### Install Dependencies

```bash
npm run setup
```

This installs dependencies for both the frontend and backend.

### Build the Rust Media Engine

```bash
npm run ytdlm:build
```

### Start Development Servers

```bash
npm run dev
```

| Service | Default Address |
|---|---|
| Frontend | http://localhost:5173 |
| Backend | http://localhost:8001 |
| API | http://localhost:8001/api |

The frontend and backend can also be started separately:

```bash
npm run web
npm run server:dev
```

For Linux deployment instructions, see the [Ubuntu 24 Setup Guide](docs/ubuntu-24-setup.md).

## Desktop Application

Wavebox includes an Electron-based Windows desktop application.

### Development

```bash
npm run desktop:dev
```

### Build Windows Installer

```bash
npm run desktop:dist
```

The configured packaging process generates a Windows installer in the `release/` directory.

The desktop package includes the frontend, local backend, media gateway, and required packaged resources.

Application data is stored under:

```text
%APPDATA%/Wavebox/
```

Optional desktop environment configuration:

```text
%APPDATA%/Wavebox/.env
```

## Production Deployment

Build the frontend:

```bash
npm run build
```

Start the production server:

```bash
npm start
```

Fastify serves the REST API and compiled frontend assets.

For public deployments:

- Use a supported Node.js runtime.
- Configure HTTPS through a reverse proxy.
- Restrict direct access to the backend port.
- Configure allowed CORS origins.
- Explicitly configure trusted proxy addresses.
- Protect environment variables and credentials.
- Maintain regular database backups.
- Review provider terms and applicable content licenses.

See the [Ubuntu deployment documentation](docs/ubuntu-24-setup.md) for additional instructions.

## Configuration

The web backend reads environment variables from `server/.env`.

The desktop application supports its own environment file in the Wavebox application data directory.

### Core Configuration

| Variable | Default | Description |
|---|---|---|
| PORT | 8001 | Backend listening port |
| HOST | :: | Backend listening address |
| DB_PATH | server/spotify_data.db | SQLite database path |
| DOWNLOADS_DIR | server/downloads | Local media cache |
| CORS_ORIGINS | Local development origins | Allowed frontend origins |
| TRUSTED_PROXY_ADDRESSES | Unset | Trusted reverse proxy addresses |
| MAX_LIBRARY_LIMIT | 500 | Maximum library limit |
| MAX_CONCURRENT_DOWNLOADS | 3 | Concurrent processing limit |
| MAX_DOWNLOAD_BYTES | 100 MB | Maximum individual media size |
| MAX_CACHE_BYTES | 2 GB | Maximum cache size |
| SEARCH_CACHE_TTL_MS | 60000 | Search cache lifetime |
| TRENDING_CACHE_TTL_MS | 900000 | Trending cache lifetime |

### Media Gateway Configuration

| Variable | Description |
|---|---|
| YTDLM_RUST_BIN | Custom media engine executable path |
| YTDLM_RUST_GATEWAY_URL | External media gateway URL |
| YTDLM_RUST_HOST | Local gateway listening address |
| YTDLM_RUST_PORT | Local gateway port |
| YTDLM_RUST_START_TIMEOUT_MS | Gateway startup timeout |
| YTDLM_RUST_PUBLIC_GATEWAY_URL | Browser-accessible gateway URL |
| YTDLM_API_KEY | Gateway authentication key |

### Optional Cloud Integration

| Variable | Description |
|---|---|
| D1_AUTH_API_URL | Cloudflare D1 authentication service |
| D1_AUTH_PROXY_KEY | Authentication proxy credential |
| R2_WORKER_URL | Cloudflare R2 Worker URL |
| R2_PROXY_KEY | R2 proxy credential |
| R2_USAGE_FILE | Local storage quota tracking file |

Never commit credentials, access tokens, cookies, API keys, or production environment files to the repository.

## API Reference

Wavebox exposes a REST API for its frontend and compatible external clients.

### Music Discovery

| Method | Endpoint | Description |
|---|---|---|
| GET | /api/search | Search music |
| GET | /api/trending | Retrieve trending content |
| GET | /api/track/:id | Retrieve track information |
| GET | /api/spotify-link | Resolve a Spotify track link |
| GET | /api/radio/:trackId | Retrieve track-based radio |
| GET | /api/lyrics | Retrieve lyrics |

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | /api/auth/register | Create an account |
| POST | /api/auth/login | Authenticate |
| GET | /api/auth/me | Retrieve current session |
| POST | /api/auth/logout | End current session |

### Library

| Method | Endpoint | Description |
|---|---|---|
| GET/POST/DELETE | /api/playlists | Playlist operations |
| GET/POST/DELETE | /api/playlists/:id | Individual playlist operations |
| GET/POST/DELETE | /api/favorites | Favorite track operations |
| GET/POST/DELETE | /api/history | Listening history operations |

### Device Presence

| Method | Endpoint | Description |
|---|---|---|
| GET | /api/devices | List online devices |
| POST | /api/devices/presence | Register or refresh presence |
| DELETE | /api/devices/presence/:deviceId | Remove device presence |

### Monitoring

| Method | Endpoint | Description |
|---|---|---|
| GET | /api/metrics | Retrieve bounded API metrics |

### Authentication Header

```http
Authorization: Bearer YOUR_SESSION_TOKEN
```

### Error Response

```json
{
  "detail": "Error description",
  "code": "ERROR_CODE"
}
```

## Device Integration

Compatible clients can register their presence through the shared Wavebox API.

Supported platform identifiers:

- android
- ios
- web
- desktop
- tv

Example device presence payload:

```json
{
  "id": "48fd6de2-1553-409f-9841-463aa4ff6fcc",
  "name": "Example Device",
  "platform": "android"
}
```

The current device presence implementation uses:

- A 20-second heartbeat interval
- A 60-second presence expiration period
- Authenticated API requests
- Session-specific device registration
- In-memory presence storage

Clients must connect to the same running API instance and use the same account to appear in a shared device list.

Device presence does not implement local network casting or remote playback synchronization.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| Ctrl + K / Cmd + K | Focus search |
| Space | Play or pause |
| Shift + Left Arrow | Previous track |
| Shift + Right Arrow | Next track |

Playback shortcuts are disabled while relevant input fields and interactive controls are focused.

## Project Structure

```text
Wavebox/
├── src/
│   ├── components/
│   │   ├── layout/
│   │   ├── music/
│   │   ├── player/
│   │   └── ui/
│   ├── context/
│   ├── data/
│   ├── hooks/
│   ├── lib/
│   ├── pages/
│   ├── store/
│   ├── styles/
│   ├── App.jsx
│   └── main.jsx
├── server/
│   ├── src/
│   │   ├── server.js
│   │   ├── config.js
│   │   ├── db.js
│   │   ├── spotifyService.js
│   │   ├── youtubeSearch.js
│   │   ├── soundcloudService.js
│   │   ├── deezerService.js
│   │   ├── audioDownloader.js
│   │   ├── lyricsService.js
│   │   └── r2Storage.js
│   └── package.json
├── electron/
├── ytdlm-rust/
├── tests/
├── scripts/
├── docs/
├── public/
├── package.json
├── vite.config.js
├── LICENSE
└── README.md
```

## Testing

Wavebox includes automated tests covering frontend behavior, backend functionality, playback state, recommendations, search quality, API behavior, and security regressions.

Run the complete test suite:

```bash
npm test
```

### Individual Test Suites

| Command | Coverage |
|---|---|
| npm run test:source | Source audits |
| npm run test:player | Playback state and settings |
| npm run test:radio | Radio recommendations |
| npm run test:radio-auth | Radio authentication |
| npm run test:recommendations | Recommendation systems |
| npm run test:search-quality | Search quality |
| npm run test:suggestions | Search suggestions |
| npm run test:catalog | Catalog selectors |
| npm run test:frontend | Frontend architecture |
| npm run test:regressions | Regression tests |
| npm run test:ui | User interface regressions |
| npm run test:matching | Media matching |
| npm run test:api | API smoke tests |
| npm run test:backend | Backend tests |
| npm run test:coverage | Backend coverage |
| npm run test:security | Security regressions |
| npm run test:security-queue | Queue security |

Contributors should run the relevant tests before submitting a pull request.

## Security

Wavebox incorporates several application-level security controls:

- Route-specific rate limiting
- Request validation
- Request body size limits
- Content Security Policy
- HTTP security headers
- Restricted error responses
- Configurable trusted proxies
- Media origin validation
- Bounded processing queues
- Configurable storage quotas
- Production HTTPS support through reverse proxies

These controls do not constitute a guarantee that the application is free from vulnerabilities.

If you discover a security vulnerability, please use [GitHub Security Advisories](https://github.com/DarkCreative1/muzikdinlemev1/security) when private vulnerability reporting is available.

Avoid publishing sensitive vulnerability details before a fix can be prepared.

## Performance

Wavebox uses several performance-oriented techniques:

- Route-based lazy loading
- Debounced search requests
- Request cancellation
- Configurable cache lifetimes
- Bounded concurrent media processing
- Rust media engine integration
- SQLite persistence
- Static asset caching
- Route-level API metrics

Performance depends on hardware, network conditions, media providers, configuration, and workload.

## Roadmap

### Playback and Experience

- [ ] Offline playback support for authorized media
- [ ] Improved synchronized lyrics scrolling
- [ ] Shareable playlist links
- [x] Desktop keyboard shortcuts
- [ ] Desktop mini player

### Infrastructure

- [ ] Complete optional Cloudflare D1 migration
- [ ] Signed R2 media delivery
- [ ] Expand automated cross-platform testing
- [ ] Improve deployment automation
- [ ] Publish reproducible performance benchmarks

### Open Source and Community

- [ ] Expand developer documentation
- [ ] Publish contribution guidelines
- [ ] Add issue and pull request templates
- [ ] Establish a formal security reporting policy
- [ ] Improve release automation
- [ ] Expand internationalization
- [ ] Publish stable API documentation

The roadmap represents planned or proposed improvements rather than guaranteed release commitments.

## Contributing

Wavebox welcomes contributions from the open-source community.

Areas where contributions are valuable include:

- Frontend development
- Backend engineering
- Rust media infrastructure
- Recommendation systems
- Accessibility
- Internationalization
- Performance optimization
- Automated testing
- Documentation
- Security improvements

### Contribution Workflow

1. Fork the repository.
2. Clone your fork.
3. Create a feature branch.

```bash
git checkout -b feature/your-feature
```

4. Implement your changes.
5. Run the relevant tests.
6. Commit your changes.

```bash
git commit -m "feat: describe your changes"
```

7. Push your branch.

```bash
git push origin feature/your-feature
```

8. Open a pull request.

Please include a clear description of the problem, the proposed solution, and relevant testing information.

For interface changes, screenshots are encouraged.

## Issues and Feedback

- [Report a Bug](https://github.com/DarkCreative1/muzikdinlemev1/issues/new)
- [Request a Feature](https://github.com/DarkCreative1/muzikdinlemev1/issues/new)
- [Browse Issues](https://github.com/DarkCreative1/muzikdinlemev1/issues)
- [Browse Pull Requests](https://github.com/DarkCreative1/muzikdinlemev1/pulls)

Bug reports should include reproduction steps, expected behavior, actual behavior, environment details, and relevant logs.

## Related Projects

| Project | Description |
|---|---|
| [ytdlm-rust](https://github.com/DarkCreative1/ytdlm-rust) | Asynchronous Rust media toolkit and gateway |
| [SpotifyWidget](https://github.com/DarkCreative1/SpotifyWidget) | Customizable Windows desktop media overlay |
| [CodeShareClone](https://github.com/DarkCreative1/CodeShareClone) | Real-time collaborative code sharing application |

## License

Wavebox's original project code is licensed under the **GNU General Public License v3.0 (GPL-3.0)**.

See the [LICENSE](LICENSE) file for the complete license terms.

Third-party components retain their respective licenses and copyright notices.

In particular:

- The bundled `ytdlm-rust/` component retains its applicable MIT license and attribution notices.
- FFmpeg and its packaged resources are subject to their applicable license terms.
- External libraries and dependencies remain subject to their respective licenses.

The GPL-3.0 license applies to software covered by that license. It does not grant rights to third-party music, artwork, trademarks, or other media content.

## Legal Disclaimer

Wavebox is an independent open-source software project.

It is not affiliated with, endorsed by, or sponsored by Spotify, YouTube, SoundCloud, Deezer, or their respective owners.

Users are responsible for complying with applicable copyright laws, provider terms of service, and content licensing requirements.

Wavebox does not grant permission to access, reproduce, distribute, or download copyrighted content without authorization.

The software is provided without warranty, as described in its applicable license.

## Author and Maintainer

**DarkCreative**

Open Source Developer & Maintainer

- GitHub: [@DarkCreative1](https://github.com/DarkCreative1)
- Website: [darkcreative.xyz](https://darkcreative.xyz)

---

<div align="center">

### Support Open Source

If Wavebox is useful to you, consider starring the repository, reporting issues, improving documentation, or contributing code.

**Built with React, Node.js, Rust, and a passion for open-source software.**

**Wavebox — Music in Motion**

</div>
