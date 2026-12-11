# Wavebox Theme Refinement Implementation Plan

> **For agentic workers:** Native inline execution. Steps use checkbox syntax for tracking.

**Goal:** Remove generic visual patterns across all Wavebox themes while improving catalog-first search, responsive hierarchy, and theme-specific page composition.

**Architecture:** Keep routing, data flow, navigation behavior, localization, and playback state shared. Give the four incumbent themes separate material, type, density, and page-composition treatments through semantic theme hooks and focused component changes. Use a disposable review database for populated visual states.

**Tech Stack:** React 18, React Router 7, CSS custom properties, Tailwind CSS 4, Fastify, SQLite, Vite.

**Spec:** User request in this Codex conversation (complete theme critique implementation, 2026-11-25).

## Global Constraints

- Preserve existing search, Spotify import, theme switching, playback, localization, and responsive behavior.
- Keep Neo-Brutalism, Digital Clay, Obsidian Studio, and Kinetic Typography visually distinct.
- Avoid generic SaaS styling, excessive cards, decorative gradients, unnecessary pills, repeated borders, meaningless effects, and excessive rounding.
- Use actual browser-rendered desktop and mobile captures for every theme.
- Do not modify production/user database content; review data lives in a disposable database.
- Do not add or run tests as part of this task; verify with build output and rendered UI.

## Review Focus

- Long Turkish titles and search strings wrap without clipping at desktop and phone widths.
- Dark-theme helper text remains legible over both canvas and raised surfaces.
- The application shell does not reserve an empty player row when nothing is playing.
- Signed-in library pages render populated playlists, favorites, history, and downloaded items.
- Search keeps catalog discovery primary and Spotify URL import available as a secondary action.

---

### Task 1: Establish populated review data and visual baseline

**Files:** No application source changes. Review fixtures stay under `artifacts/impeccable-review/`; browser screenshots were inspected in the CUA session and are not persisted in the repository.

- [x] Create a disposable SQLite database with public track metadata and generated review-only library records.
- [x] Start the API with only the audio gateway disabled for this visual session; start Vite with the repository-compatible config loader.
- [x] Capture or use the prior rendered baseline for the shared shell and four existing themes.

### Task 2: Make catalog search the primary shared action

**Files:**
- Create: `src/components/layout/CatalogSearch.jsx`
- Modify: `src/components/layout/Topbar.jsx`
- Modify: `src/components/layout/Sidebar.jsx`
- Modify: `src/pages/SearchPage.jsx`
- Modify: `src/styles/index.css`

- [x] Reuse one labeled catalog-search control in the top bar and Search page; show only the page-level instance on `/search`.
- [x] Make Spotify import a compact, disclosure-based secondary flow while preserving its handler and error/loading states.
- [x] Remove duplicate Library-tab shortcuts and duplicate settings entry while retaining every destination through the Library tabs and top-bar settings.
- [x] Keep the mobile bottom navigation and menu behavior intact.

### Task 3: Author four visual systems and page compositions

**Files:**
- Modify: `src/context/ThemeContext.jsx`
- Modify: `src/styles/index.css`
- Modify: `src/pages/HomePage.jsx`
- Modify: `src/pages/LibraryPage.jsx`
- Modify: `src/pages/SearchPage.jsx`
- Modify: `src/pages/AlbumPage.jsx`
- Modify: `src/pages/ArtistPage.jsx`
- Modify: `src/pages/PlaylistPage.jsx`
- Modify: `src/pages/TrackPage.jsx`
- Modify: `src/components/music/CollectionHero.jsx`
- Modify: `src/components/music/MediaCard.jsx`
- Modify: `src/components/music/MediaShelf.jsx`
- Modify: `src/components/music/TrackTable.jsx`
- Modify: `src/components/player/MobileNowPlaying.jsx`
- Modify: `src/components/layout/MobileNavigation.jsx`

- [x] Reduce Neo frame and shadow repetition while keeping square geometry and print-like color blocks.
- [x] Rebuild Digital Clay around warm mineral hues, measured radii, single soft depth cues, and quieter page density.
- [x] Preserve Obsidian's dark reading surface and mint action hierarchy while removing redundant glow/mesh decoration.
- [x] Give Kinetic a distinct display/body contrast, oversized editorial titles, flatter list rhythm, and one restrained acid accent role.
- [x] Add theme-specific home, search, library, and collection composition hooks; keep navigation and playback semantics shared.
- [x] Correct shared component inline colors, mobile Neo-only shadows leaking into other themes, long-title overflow, and idle-player spacing.

### Task 4: Make theme choice legible before selection

**Files:**
- Modify: `src/components/ui/SettingsDialog.jsx`
- Modify: `src/context/ThemeContext.jsx`
- Modify: `src/styles/index.css`

- [x] Replace palette dots and jargon-heavy cards with compact, accessible theme choices that include meaningful miniature page previews.
- [x] Keep active state, keyboard operation, immediate theme preview, localization, and narrow-screen scrolling intact.

### Task 5: Verify the complete theme and route matrix

**Files:** Rendered browser screenshots inspected during the CUA review; screenshots are not persisted in the repository.

- [x] Run the requested Impeccable playbooks in sequence: clarify, shape, distill, quieter, typeset, layout, colorize, polish.
- [x] Review populated Home, Search, Library, Album, Artist, Playlist, and Track pages in all four themes.
- [x] Inspect actual desktop and mobile browser screenshots for all four themes, including responsive text and populated states.
- [x] Run the Impeccable detector once against the changed UI targets; remove the unnecessary Kinetic grid texture while retaining intentional sidebar and playback-rail transitions.
- [x] Record final theme scores and limitations, including audio-service and environment constraints.

## Final visual scores

| Theme | Before | After | Assessment |
| --- | ---: | ---: | --- |
| Neo-Brutalism | 6.2 | 8.1 | Keeps its blunt print-like geometry while reducing frame and shadow repetition. |
| Digital Clay | 5.7 | 8.1 | Warm mineral colors and quieter spacing now read as a deliberate soft material system. |
| Obsidian Studio | 7.5 | 8.3 | Strong dark foundation preserved; glow and secondary-color noise reduced. |
| Kinetic Typography | 6.5 | 8.4 | Editorial type and flatter rhythm lead the identity without a decorative grid. |

Scores are subjective visual judgments after rendered review. Audio playback could not be verified because the local audio gateway was disabled; playlist-library cover previews are limited by the current API payload.
