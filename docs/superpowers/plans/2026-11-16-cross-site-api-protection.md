# Cross-Site API Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Stop untrusted cross-site browser requests from triggering persistent and download-queue side effects in anonymous API routes.

**Architecture:** Add one shared Fastify route hook in `server/src/server.js` and attach it only to `/api/download`, `/api/resolve/:trackId`, `/api/search`, and `/api/trending`. Allow configured CORS origins, same-origin browser traffic, and requests without browser metadata; return a stable 403 response for unconfigured foreign origins or Fetch Metadata marked cross-site.

**Tech Stack:** Node.js 20, Fastify, `@fastify/cors`.

**Spec:** `docs/superpowers/specs/2026-11-16-security-abuse-design.md`

## Global Constraints

- Preserve explicitly configured cross-origin frontends.
- Preserve same-origin app traffic, including when its origin is not listed in `CORS_ORIGINS`; if Fetch Metadata is absent, accept only an exact match to the effective request origin.
- Preserve direct API clients that send neither `Origin` nor `Sec-Fetch-Site`.
- Reject before any catalog write, provider lookup, or download queue action.
- Reject a present empty `Origin` and unconfigured same-site sibling requests.
- Do not add or run tests; use source review for verification.

## Review Focus

- URL-encoded cross-site form POST to `/api/download` — confirm route hook returns 403 before `trackPayload` or downloader calls.
- Cross-site embedded GET to `/api/resolve/:trackId` — confirm `Sec-Fetch-Site: cross-site` is rejected even when GET has no `Origin` header.
- Explicitly configured cross-origin frontend — confirm its allowed Origin reaches the handler even when Fetch Metadata says cross-site.
- Same-origin deployment whose host is not in `CORS_ORIGINS` — confirm `Sec-Fetch-Site: same-origin` remains accepted and, when Fetch Metadata is absent, only an exact scheme-and-authority Origin match is accepted.
- Same-site sibling request with no Origin — confirm it is rejected; a present empty Origin is rejected too.
- Command-line/API request with neither browser header — confirm the public route remains callable.

---

### Task 1: Guard anonymous routes with side effects

**Files:**
- Modify: `server/src/server.js`

**Interfaces:**
- Produces: Fastify hook `guardCrossSiteSideEffects(req, reply)` used by the four named route registrations.

- [ ] **Step 1: Add the shared guard**

  Add `guardCrossSiteSideEffects(req, reply)` near the existing request/auth helpers. It must allow a configured `Origin` and requests marked `Sec-Fetch-Site: same-origin`. If Fetch Metadata is absent and Origin is present, allow it only when its parsed origin exactly matches the request's effective scheme and authority. Reject a present empty Origin, unconfigured same-site sibling requests, and `Sec-Fetch-Site: cross-site` unless the Origin is configured, returning `403` with code `CROSS_SITE_REQUEST_BLOCKED`. With both headers absent, return without a response for direct API clients.

- [ ] **Step 2: Attach the guard before each side-effecting route handler**

  Register the guard as route `onRequest` for `/api/download`, `/api/resolve/:trackId`, `/api/search`, and `/api/trending`. Keep all other routes and route handler behavior unchanged.

- [ ] **Step 3: Review the five request cases**

  Trace each case in Review Focus through the hook and verify the hook runs before body parsing and handler side effects. Do not run the test suite.
