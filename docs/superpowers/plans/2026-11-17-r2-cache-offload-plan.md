# R2 cache offload plan

## Tasks

1. Add a nullable/defaulted `r2_key` track column and focused DB helpers that preserve library state when a local cache is offloaded.
2. Add an R2 upload verification path and make successful offload update metadata before removing local bytes; retain local files on every failure path.
3. Stream R2-backed tracks through `/api/resolve`, `/api/stream`, `/api/status`, `/api/download`, `/api/download-file`, and library enrichment, including byte ranges.
4. Add regression coverage for verified upload/deletion, failed upload retention, remote playback/ranges, and R2-backed library status.
5. Inventory completed audio in `server/downloads`, offload each item, and delete only those with verified R2 copies. Leave partials and unrelated files untouched.
6. Restart the backend and verify health plus a real R2 stream without a local cache file.
