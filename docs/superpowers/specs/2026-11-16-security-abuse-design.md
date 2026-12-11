# Security Abuse Fixes Design

## Goal

Close the confirmed cross-site resource-abuse path in public API routes and remove the audited, unused `shadcn` CLI dependency chain without changing the app's runtime stack.

## Confirmed findings

1. CORS denial omits browser access headers but does not stop route execution. A cross-site form can POST to `/api/download`; cross-site navigations or embedded requests can call `/api/resolve/:trackId`. Both can persist catalog data and start downloads. `/api/search` and `/api/trending` also persist results and prewarm downloads. Existing per-IP limits and queue bounds reduce impact but do not prevent the actions.
2. The root development dependency graph reports advisories through `shadcn`: `deepmerge` has a prototype-pollution advisory with no patched release, and `minimatch` has a patched denial-of-service advisory. The server dependency graph and root production dependency graph report no advisories. `shadcn` has no code or script usage; `components.json` remains as configuration.

## Approaches considered

- Add a shared server-side Origin and Fetch Metadata guard only to the four anonymous routes with persistent/prewarm side effects. This keeps regular public reads and media playback unchanged and preserves same-origin requests plus explicitly allowed CORS origins. **Selected:** narrowest route and compatibility impact.
- Remove persistence and download prewarming from GET routes, and protect `/api/download` separately. This changes search/trending/resolve behavior more broadly and risks playback regressions.
- Add a custom browser request header and require it for these routes. This is explicit, but changes the frontend and requires public cross-origin API clients to adopt the header.

## Design

- Add a shared route guard for `/api/download`, `/api/resolve/:trackId`, `/api/search`, and `/api/trending`.
- Allow requests from configured `CORS_ORIGINS` and genuine same-origin browser requests. If Fetch Metadata is absent but `Origin` is present, allow an unconfigured origin only when it exactly matches the request's effective scheme and authority. Reject unconfigured foreign origins, same-site sibling requests, and browser requests marked `Sec-Fetch-Site: cross-site`; a present but empty `Origin` is invalid. Requests without either header remain usable by non-browser API clients.
- Return a stable `403` JSON error before any catalog write, provider lookup, or download queue action.
- Remove `shadcn` from root `devDependencies` and the lockfile graph. Keep `components.json`; no runtime or build code depends on the CLI.

## Constraints and scope

- Preserve anonymous search, playback, and direct API-client behavior outside cross-site browser contexts.
- Preserve explicitly configured cross-origin frontends.
- Do not change account authorization, database schema, media streaming, or provider resolution.
- Do not add tests or run the test suite. Verify with dependency audit and manual source review.

## Review checklist

- Untrusted cross-site browser requests to each of the four routes receive `403` before side effects.
- Same-origin app traffic and origins listed in `CORS_ORIGINS` continue to reach handlers.
- Requests without browser metadata continue to support command-line/API clients.
- Removing the local CLI leaves build/runtime dependencies intact and eliminates the `shadcn` advisory graph.
- Backend and root production dependency audits remain clean.
