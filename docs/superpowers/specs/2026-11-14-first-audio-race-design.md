# Fast Uncached Playback Design

## Intent

Reduce click-to-first-audio time for an uncached, directly selected YouTube track. Preserve its exact video identity and existing yt-dlp fallback.

## Goals

- Race configured Piped and yt-dlp audio URL resolution for the selected video; choose by first valid media byte.
- Let the first valid audio response provide playback bytes while those same bytes are saved to the normal local cache.
- Prefer healthy, fast configured Piped endpoints and temporarily skip endpoints that repeatedly fail or time out.
- Keep R2, downloaded-file playback, and yt-dlp fallback behavior intact.

## Non-goals

- No Rust migration.
- No audio pre-download or use of an existing cached song to claim a cold-path speedup.
- No alternate-song matching for a directly selected YouTube ID.
- No promise of a hard wall-clock bound when remote providers or the user's network are slow.

## Approach

With trusted Piped endpoints configured, start the Piped resolver and yt-dlp's metadata-only audio URL resolution concurrently for the exact selected video ID. Download each candidate into its own temporary partial file. The first valid media byte claims playback; stream that winner to the active client while teeing it to the normal cache file, then abort the loser. Stop the race after 400 ms and continue through the established yt-dlp path if no candidate wins. Without configured Piped endpoints, skip this race entirely. Accept comma-separated endpoints and the legacy single-endpoint setting; cool down repeatedly failing or losing endpoints for 30 seconds.

## Constraints

- Node.js 20 and existing Fastify/Node stream conventions.
- Preserve cache quotas, minimum-file validation, cleanup, MIME handling, and current source-confidence rules.
- A Piped candidate must correspond to the exact selected 11-character video ID and have a valid audio response.
- Do not add dependencies or change the UI/database schema.

## Acceptance

- Tests prove exact-ID resolution, endpoint race/cooldown, first-byte winner selection, loser cancellation, direct client streaming plus disk persistence, and yt-dlp fallback.
- A fresh uncached browser benchmark with R2 disabled confirms first `playing`, source status, and completed final file.
- Record latency distribution and provider configuration needed for the faster path; report network variance honestly.

## Verification status

Backend tests cover concurrent Piped/yt-dlp source startup, first-byte winner selection, loser cancellation, endpoint cooldown, no-endpoint fallback, direct client streaming, and cache persistence. A live cold-browser comparison is still unverified: no Piped address is configured, and the public instances tested from this machine did not return usable audio.
