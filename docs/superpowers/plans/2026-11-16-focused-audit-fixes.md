# Focused Audit Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the three confirmed account-state, retry, and playlist-count defects without changing the backend API or project architecture.

**Architecture:** Keep the fixes in the existing React contexts and components. Scope library state to the authenticated user ID, retrigger Home's existing cancellable effect on retry, and display the playlist count field already returned by Fastify.

**Tech Stack:** React 18, JavaScript ES modules, Fastify 5 API (unchanged).

**Spec:** `docs/superpowers/specs/2026-11-16-focused-audit-fixes-design.md`

## Global Constraints

- Preserve the current React, Fastify, and SQLite architecture and API contract.
- Make no database/schema or dependency changes.
- Do not change active-download Range behavior in this plan.
- Do not add or run tests unless the user asks to test or verify the implementation.
- Leave the local SQLite database and downloaded media untouched.

## Review Focus

- Logout or account switch: personal collections for the prior identity are hidden immediately and cleared; a different identity gets a fresh fetch.
- Stale in-flight request: completion from a previous identity must not publish data into the current view.
- Auth still loading: the library must not issue an unauthenticated fetch or briefly expose retained state.
- Failed endpoint during a refresh: a failed request for the current user must not reveal another user's collections.
- Home error state: retry must start a new request and retain abort-on-unmount behavior.

---

### Task 1: Scope library state to the active account

**Files:**
- Modify: `src/context/LibraryContext.jsx`

**Interfaces:**
- Consume `user` and `loading` from `useAuth()`; `App.jsx` already places `LibraryProvider` inside `AuthProvider`.
- Keep the existing `useLibrary()` fields and mutation method signatures unchanged.

- [x] **Step 1: Read the active identity**

  Import `useAuth`, derive `userId` from `user?.id`, and wait for auth initialization before fetching personal library endpoints.

- [x] **Step 2: Bind refresh and visible data to that identity**

  On logout, clear playlists, favorites, history, downloaded library, and the loaded identity. On an identity change, clear or withhold prior data, abort the previous controller, and fetch for the new identity. Track which identity owns the published data and expose empty arrays until it matches the active user, so the old account is hidden before the new effect runs. Keep the existing `Promise.allSettled` behavior and ensure an aborted request cannot publish results.

- [x] **Step 3: Review the context transition paths**

  Manually inspect initial auth loading, unauthenticated state, login, logout, account switch, aborted refresh, and action-triggered refresh. Confirm the context's public shape is unchanged.

### Task 2: Make Home retry start a fresh cancellable request

**Files:**
- Modify: `src/pages/HomePage.jsx`

**Interfaces:**
- Preserve existing HomePage props, API calls, and state-view copy.

- [x] **Step 1: Retrigger the effect on user retry**

  Add a retry/request key to component state. Keep creation and cleanup of the `AbortController` in the effect, depend on the key, and make the error action increment it. Remove the out-of-scope `loadHome` reference.

- [x] **Step 2: Review retry and unmount paths**

  Manually inspect the initial request, error render, retry, successful retry, and unmount during a request. Confirm each attempt gets a fresh controller and the UI still clears loading/error state correctly.

### Task 3: Display the API playlist count

**Files:**
- Modify: `src/components/layout/Sidebar.jsx`

**Interfaces:**
- Read the existing `/api/playlists` item shape: `track_count` from `server/src/db.js:listPlaylists`.

- [x] **Step 1: Use the count field with a compatibility fallback**

  Render `playlist.track_count ?? playlist.tracks?.length ?? 0` in the badge.

- [x] **Step 2: Review the list and detail shapes**

  Manually confirm the sidebar handles the list response and still falls back to `tracks.length` for a full playlist object.

## Completion Review

- [x] Manually review the three modified source files against the design note.
- [x] Confirm no API, schema, dependency, database, or download-file changes were introduced.
- [x] Do not run tests or a build unless the user asks for verification.
