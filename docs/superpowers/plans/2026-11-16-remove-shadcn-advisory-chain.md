# Remove shadcn Advisory Chain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Remove the unused root development CLI whose dependency graph contains the reported `deepmerge` and `minimatch` advisories.

**Architecture:** Remove the direct `shadcn` development dependency and let npm update the root lockfile. Keep `components.json` and all runtime/build dependencies unchanged.

**Tech Stack:** npm, Node.js 20.

**Spec:** `docs/superpowers/specs/2026-11-16-security-abuse-design.md`

## Global Constraints

- Remove only the unused `shadcn` CLI and its now-unneeded lockfile dependency graph.
- Keep `components.json`, application runtime dependencies, and build scripts unchanged.
- Do not add or run tests; verify with npm dependency audits and source review.

## Review Focus

- A full root audit may include development dependencies — confirm it no longer reports advisories from `shadcn`, `deepmerge`, or its `ts-morph`/`minimatch` chain.
- Root production audit — confirm it remains clean.
- Backend audit — confirm it remains clean.
- App build/runtime dependencies — confirm they were not removed or rewritten.
- `components.json` — confirm the UI generator configuration remains intact.

---

### Task 1: Remove the unused CLI dependency

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: Current root npm dependency graph.
- Produces: Root dependency graph without `shadcn` or its exclusively transitive advisory packages.

- [ ] **Step 1: Remove the direct development dependency**

  Run `npm uninstall --save-dev shadcn` from the repository root so `package.json`, `package-lock.json`, and the local install stay synchronized.

- [ ] **Step 2: Review remaining references**

  Confirm no package script or application source imports the removed CLI. Keep `components.json` unchanged.

- [ ] **Step 3: Audit dependency trees**

  Run `npm audit --json`, `npm audit --omit=dev --json`, and `npm --prefix server audit --json`. Confirm the former `shadcn` advisory chain is absent and root production/backend trees report zero advisories. This is dependency security verification, not a test run.
