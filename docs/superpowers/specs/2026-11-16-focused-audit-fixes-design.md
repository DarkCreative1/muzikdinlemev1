# Focused Audit Fixes Design

## Goal

Fix three confirmed user-facing defects found during the repository review while keeping the current React, Fastify, and SQLite architecture and API contract intact.

## Confirmed findings

1. `LibraryProvider` fetches personal playlists, favorites, history, and library data only once. Those values can remain in React state after logout or an account switch.
2. `HomePage` defines `loadHome` inside its mount effect, then references it from the error-state retry button outside that scope. The retry path throws when the error view is rendered.
3. The sidebar reads `playlist.tracks.length`, while the playlist-list API returns `track_count`; playlist badges therefore display zero.

## Design

- Keep personal-library state associated with the authenticated user ID. When authentication is unresolved, avoid rendering a prior user's data. On logout, clear the personal collections; on login or account change, reload them and abort the previous user's in-flight requests. Ignore responses that belong to a prior identity.
- Keep Home's request lifecycle in its effect. Make retry increment a request key so the effect starts a fresh request with a fresh `AbortController` and preserves unmount cancellation.
- Render a playlist count from `track_count`, with `tracks.length` as a fallback for any full-playlist data shape.
- Keep backend routes and response formats unchanged.

## Scope boundary

The in-progress download branch of `/api/stream/:trackId` advertises byte ranges but does not return the same range status and headers as the completed-file branch. Its correct behavior depends on the product's expectations for seeking before a download completes, so this focused change records it for a separate backend streaming design and does not alter it.

No database/schema changes, dependency changes, broad refactors, test additions, or test execution are included in this scope.

## Review checklist

- A logged-out or different account view cannot see the previous user's playlists, favorites, history, or downloaded-library list.
- A new account loads its own library data and an older request cannot replace it later.
- The Home error action starts another trending request without referencing an out-of-scope function.
- Sidebar playlist badges show the count returned by the API.
- Review the final source diff manually; do not run tests unless requested.
