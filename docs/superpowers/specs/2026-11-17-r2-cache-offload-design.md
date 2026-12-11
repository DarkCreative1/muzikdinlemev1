# R2 cache offload design

## Intent

Keep app-managed audio in Cloudflare R2 after a complete download and remove the local cache copy only after the R2 object is confirmed. Playback should stream from R2 so playing a saved track does not recreate a persistent local copy.

## Scope and safety

- Manage only supported completed audio files in `server/downloads`.
- Keep incomplete `.part` files and unrelated files untouched.
- Keep a local file when R2 is disabled, upload fails, or remote verification fails.
- Preserve downloaded-library metadata while the object is stored in R2.
- Honor HTTP byte ranges while proxying R2 playback and file exports.

## Approach

Use a persisted R2 object key on the track row and stream the object through the existing backend routes. This avoids downloading the object to local disk on every play. Rehydrating to disk would contradict the goal of keeping the machine clear, and deleting immediately without a verified R2 copy risks losing media.

## Behavior

After a complete local download, upload to the existing Worker, verify a ranged read and expected object size, record the R2 key, then remove the local file and release its cache accounting. If local streams are still using the file, defer deletion until they close. A failed upload or verification leaves the local copy intact.

For existing completed cache files, apply the same upload, verify, metadata update, and delete sequence one file at a time. Do not touch files outside the app cache.
