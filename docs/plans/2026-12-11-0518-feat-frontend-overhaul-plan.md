---
title: Frontend Factory Simulation Experience Overhaul - Plan
type: feat
date: 2026-12-11
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Frontend Factory Simulation Experience Overhaul - Plan

## Goal Capsule

- **Objective:** The frontend becomes a complete factory simulation experience: every customization the backend supports is reachable in the UI, run results are aesthetic at a glance yet precise on inspection, and a user can design, schedule, run, and understand a factory's day-by-day behavior without reading raw event JSON.
- **Means:** A leveled display hierarchy (overview → operating grid → day detail → raw log) over the existing snapshot/event derivations, in-place editing completeness, a first-class schedule surface, client-derived results analytics first, and only then small lockstep backend contracts (structured diagnostics, KPI summary record, estimate endpoint) (KTD1-KTD8).
- **Authority:** Backend reality (`backend/openapi.yaml`, `backend/internal/simdomain`, `backend/internal/simrunner`, C++ model/CLI) outranks design preference; the day-based deterministic design in `docs/plans/2026-12-11-0337-feat-deterministic-day-simulation-plan.md` and `docs/architecture.md` outranks new invention. Ideas requiring API/simulation changes are explicitly phased behind frontend-only wins.
- **Execution profile:** One branch per unit as today, units landing independently in dependency order; frontend-only units first. U8 (backend contracts) and the TS validator/consumer side of U9 land **atomically in one commit** — never ship the new `run_summary` record or structured diagnostics to a strict TS validator that rejects them, or vice versa. U8 is gated only on the U6 client-derivation design.
- **Stop conditions:** Stop if a proposed visualization needs data not on the wire and not derivable client-side without a contract change that hasn't been scoped in U8; stop if a unit would break the exact-key contract in fewer than all four implementations at once.

---

## Product Contract

### Summary

Overhaul `frontend/` from a functional single-component demo into a leveled simulation experience: complete in-place editing, a first-class schedule surface, an aesthetically disciplined run view (stock, alerts, work-in-progress, day detail), a results layer (orders, scrap, utilization, stock-outs) derived from data already on the wire, small-multiples stacks charts, robust run-flow errors, and keyboard/responsive parity — with three small backend contracts added only where the wire genuinely lacks the data.

### Problem Frame

The backend refactor is complete and the API is richer than the UI. The frontend today: a 2,200-line editor component owns storage, settings, health, playback, CRUD, clipboard, undo, import/export, and run orchestration (`factory-simulation-editor.tsx`); part fields can only be edited by manufacturing new named templates; the Parts palette tab is display-only; schedule editing is buried in a generic Settings dialog, clearing numeric fields sends `0` (invalid), and deleting a block orphans its calendar and permanently blocks saving with an opaque message; the run grid in snapshot mode ignores every intraday event (stock-outs, failures, scrap are invisible unless the user opens the raw log at the right moment); buffer stock is hover-text only; Viewing mode shows no run data at all; no KPI or order-board exists anywhere despite the event stream containing everything needed; the stacks chart has four raw gridlines, no intermediate x ticks, and no capacity lines; run errors collapse 413/422/500 into generic strings (the run-422 body is not even parsed); and the layout is desktop-only (960px minimums, right-click wiring, mouse-only canvas). None of this needs new simulation behavior to fix — most of it needs exposing, aggregating, and presenting data the backend already emits.

### Key Decisions

- Display hierarchy follows established HMI practice: overview first, detail on demand. (Inspiration: Rockwell Automation's HMI style guide display levels — Level 1 overview with KPIs and top alarms, Level 2 primary operating display designed first, Level 3 detail, Level 4 support; progressive disclosure so the first screen assimilates quickly.) Governs R10-R14.
- Color is reserved for abnormality; routine state is muted and distinguished by icon/text as well as hue. (Same HMI tradition: grays for normal operation, saturated color only for alarms/exceptions, so exceptions pop without training.) Governs R11, R16.
- Stacks over time use small multiples — one panel per buffer/item sharing the day axis — instead of one overplotted multi-line chart. (Inspiration: Tufte's small multiples as popularized by Stephen Few's "Time on the Horizon" — shared scales for comparability, color reserved for exceptional values, hover for detail; Datawrapper's small-multiples guidance — per-series panels, independent scales when magnitudes differ wildly.) Governs R13.
- Node-editor interactions borrow established graph-editor patterns, adapted to the grid: drag-connect wiring with visible handles (not right-click-only), validation state on the node face, disconnect from the inspector, add-from-connection. (Inspiration: the Nodes graph-editor manual — canvas/inspector/log panes, active/warning/error node states, port drag-connect with inspector disconnect; RobCo's flow-editor docs — pan/zoom navigation, multi-select, add-node-from-connection.) Governs R3-R6.
- Client-derived analytics ship before backend KPIs: everything derivable from retained events+snapshots is derived in sim-view; backend-computed KPIs arrive later as a summary record and *replace* client approximations behind the same UI. Governs R12, R19.

### Requirements

**Editing completeness**

- R1. Every model field is editable in place on existing objects: block id and numeric position, all part fields on assigned parts (not only at template creation), wire endpoints/delay, with visible validation instead of silent snap-backs.
- R2. Part and block templates support rename and delete, not only append; switching a block's machine type preserves compatible parts instead of discarding all of them.
- R3. Wiring works by drag from a visible handle (mouse and touch), in addition to the existing right-click flow; disconnect is available from the connection inspector.
- R4. The Parts palette is actionable (apply/create from palette), and the part editor follows the currently inspected block.
- R5. Undo covers moves, property/part/schedule edits, and clear-grid; redo exists; silent no-ops (occupied cell, duplicate wire) produce visible feedback.

**Schedule as a first-class surface**

- R6. Horizon, warmup, seed, orders, and calendars live in a dedicated schedule surface (not buried in generic Settings), with per-field errors, clearable-to-default numeric fields, order-item autocomplete from existing part items, stable row identity, and mode-gated editing (no schedule edits in Run/Viewing).
- R7. Deleting a block removes its calendar and any stale references; the schedule can never be silently un-savable due to invisible orphans.
- R8. Export/import round-trips the schedule (envelope-aware import), so a saved design file is self-describing.

**Run visuals (aesthetic, data-true)**

- R9. The grid face shows buffer fill level against capacity, job counts, and machine status by icon + label + color (never color alone).
- R10. Intraday exceptions are visible on the grid in snapshot mode: per-block day badges/counts for stock-outs, failures/shift-offs, and scrap losses from that day's events.
- R11. Work-in-progress markers are individually identifiable (job id, order incl. `push-<item>`, next step, quantity in tooltip/detail), multi-job safe, and unresolved references warn instead of vanishing silently.
- R12. Playback labels speeds honestly (days/sec), slider and day label agree on one denominator, and seeking is snap-exact (current purity preserved).
- R13. Stacks-over-time becomes small multiples: one panel per buffer/item, shared day axis with intermediate ticks, capacity line per panel where known, hover + keyboard crosshair synced to playback day, click/keyboard seek, legend isolate-on-hover.
- R14. Viewing mode presents the same run data as Running (today it renders an idle grid).

**Results layer**

- R15. An orders board tracks every real order (released → completed/late/cancelled, fulfilled quantity vs ordered) plus push-production volume, from wire data alone.
- R16. Aggregates are visible without raw-log spelunking: scrap/yield totals, stock-out counts, resource utilization/downtime from snapshot statuses, WIP over time, throughput (completions/day) — warmup-aware (client-side window filter).
- R17. Verification diagnostics render as a structured, navigable list; when structured diagnostics land (R20), entries link to the offending block.

**Run-flow robustness**

- R18. Every HTTP status gets specific guidance: 413 names the estimate/budget and suggests shrinking horizon/quantities, run-422 parses `errors[]`, 400s surface the backend's specific message, network/503/403 keep hints; long diagnostics are never truncated to a 40-character slot.
- R19. Runs are cancellable (AbortController through to the Go request context that already cancels the CLI), re-entering Run with an unchanged design replays the cached result instead of re-executing, and mode switches during flight cannot land results on the wrong view.
- R20. Health/readiness distinction is honest in UI copy (liveness 204 ≠ CLI configured), and demo runs remain clearly labeled while gaining a coherent (legacy-path) presentation.

**Backend contracts (lockstep, only where the wire lacks data)**

- R21. Structured diagnostics: verify/compile problems travel as `{severity, path, message, blockId?}` objects end to end (C++ verify → CLI → Go → OpenAPI → TS), replacing stderr string-splitting and the 500-masking quirk.
- R22. A trailing `run_summary` NDJSON record carries the C++-computed KPI report (windowed post-warmup, incl. mean/p95 cycle time, utilization, buffer mean/max, late/stock-out counts) plus run metadata hashes; Go validates it as a composite payload and TS consumes it behind the results UI.
- R23. A pre-flight estimate endpoint returns `{estimatedBytes, budgetBytes}` reusing the Go estimator, so the run UI can show budget headroom and explain 413s numerically.
- R24. Known Go↔CLI mismatches become clean 400s: `priority` bounded to int32, calendars restricted to blocks that compile a processor resource.

**Platform quality**

- R25. Keyboard parity: placement, wiring, delete, nudge, undo/redo, and playback (play/pause, day step, seek) are keyboard-operable; dialogs trap and return focus; aria-live scopes are narrowed to announcements.
- R26. Responsive layout replaces desktop-only minimums (fluid panels, breakpoints, touch targets ≥ 40px, touch wiring), so the app is usable on small screens.
- R27. The package itself owns its dark-mode styling via `dark:` variants/design tokens (no demo-app CSS override hack), and heavy auxiliaries (stacks chart, events dialog) lazy-load in the demo shell per Next.js 16 dynamic-import guidance. (Context7: Next 16 lazy-loading docs — `next/dynamic`/`React.lazy` defer client components until needed.)

### Actors

- A1. Designer/operator (single user, local demo): designs, schedules, runs, inspects.
- A2. Host application (Orbit web, future): embeds the packages with injected storage/transport.

### Key Flows

- F1. Design → schedule → run → understand
  - **Trigger:** User creates a line, sets a schedule, runs it.
  - **Actors:** A1
  - **Steps:** Edit blocks inline (parts, positions, ids); open the schedule surface (horizon/orders/calendars with per-field errors); switch to Run — verify diagnostics link to blocks, budget meter shows headroom; playback scrubs by day across grid/inspector/stacks; results layer summarizes orders, scrap, utilization, stock-outs.
  - **Outcome:** One continuous surface from design intent to simulation verdict.

- F2. Exception detection during playback
  - **Trigger:** A day with stock-outs, a late order, or a down resource occurs.
  - **Actors:** A1
  - **Steps:** Overview/badges surface the exception count on the affected block that day; clicking seeks to the day and opens its detail (events, job list, buffer before/after).
  - **Outcome:** Abnormalities find the user; routine days stay quiet.

### Acceptance Examples

- AE1. Given an existing processor block, when the user edits `scrapPercent` in its inspector and saves, then the design persists with the new value and no new template was created (Covers R1).
- AE2. Given a block with a calendar, when the block is deleted, then its calendar is gone and the design still saves and runs (Covers R7).
- AE3. Given a 365-day simulator run, when the user scrubs to a day with a stock-out, then the affected block shows a stock-out badge that day and its detail lists the shortfall events (Covers R10, F2).
- AE4. Given schedule orders, when the run completes some late, then the orders board lists every order with fulfilled/ordered quantities and late flags matching the `order_completed` events (Covers R15).
- AE5. Given a horizon that estimates over budget, when the user opens Run, then the budget meter shows the estimate vs 16 MiB and running explains the 413 numerically before/without a generic failure (Covers R18, R23).
- AE6. Given a demo (snapshot-less) run, when presented, then it is labeled demo and the legacy grid path still renders it coherently (Covers R20).

### Success Criteria

- Every backend-supported scenario/part field is reachable in the UI without templates-as-workaround (field-coverage checklist in U3/U4 tests).
- A 365-day sample run scrubs at 50 ms/tick with no per-frame full re-derivation measurable in the events dialog or grid (memoization unit's before/after derivation counts recorded).
- `pnpm test` + `pnpm typecheck` green throughout; Playwright covers run → day seek → stacks → orders board.

### Scope Boundaries

In scope: frontend overhaul (sim-view, simulation-ui, thin apps/web wiring), the three lockstep backend contracts in R21-R24, client-derived analytics.

#### Deferred to Follow-Up Work

- Minimap and node grouping/commenting (borrowed patterns, not needed at current grid scale).
- Cosmetic day-to-day marker interpolation (purely cosmetic motion; day-stepped markers fully convey day-unit state, and it can be added later in the UI alone if user testing demands it).
- Stochastic demand/failure distributions and interactive `inject()` sessions (require simulation-side producers, not just UI).
- Replications UI (needs multi-run framing contract, effort M-L).
- Snapshot cadence options and intra-day snapshots (S-M/L; only day snapshots exist on the wire).
- Collaborative/multi-user editing and server persistence (Orbit-level concerns).

#### Outside this product's identity

- A generic node/string-programming editor, a SCADA/HMI product, or a charting library — the surface stays a factory simulation front-end over this backend.

### Sources

- Rockwell Automation, *Process HMI Style Guide* (WP023): four display levels, progressive disclosure, Level 1 KPIs/top alarms, muted normal-state palette with color reserved for abnormal.
- Stephen Few, "Time on the Horizon" (Perceptual Edge): small multiples with shared scales, color variations for exceptions, hover detail on demand.
- Datawrapper, "What to consider when creating small multiple line charts" (2024): per-series panels, independent scales when magnitudes differ, readability over overplotting.
- Nodes.io manual (graph editor): canvas/inspector/log panes, node state borders (active/warning/error), port drag-connect with inspector disconnect, comments/groups.
- RobCo flow-editor documentation: pan/zoom/fit navigation, multi-select, add-node-from-connection, undo/history surfaces.
- Context7 / Next.js 16 docs: lazy loading client components (`next/dynamic`, `React.lazy`) for deferring heavy auxiliaries.
- Project: `docs/architecture.md`, `docs/plans/2026-12-11-0337-feat-deterministic-day-simulation-plan.md`, `backend/openapi.yaml`, `backend/internal/simdomain`, `backend/internal/simrunner`, `core/include/factory/model/*` (capability map verified against code for this plan).

---

## Planning Contract

### Key Technical Decisions

- KTD1. Leveled display hierarchy over existing derivations: Level 1 overview strip (orders summary, top exceptions, budget), Level 2 operating grid + timeline (primary, designed first), Level 3 day/block detail (inspector, today-exception lists), Level 4 support (events log, raw JSON). No new state manager; levels are layout over the same `daily-state` index. Governs R9-R17.
- KTD2. Client-derived analytics first, backend KPIs second: U6 derives orders/scrap/utilization/stock-out/WIP aggregates in sim-view from retained events+snapshots (warmup filtering client-side); U8/U9 later swap in the backend `run_summary` record behind the same components, using it as ground truth where present. Governs R15-R16, R22.
- KTD3. KPI delivery as a trailing `run_summary` NDJSON record (new event type, composite payload = `kpi_report` + metadata hashes), emitted by the CLI after the day loop by calling `finish()`; Go validates it like `day_snapshot`; TS validates and consumers prefer it over derivations. Rejected: separate summary endpoint (extra round trip, breaks one-shot stream simplicity) and Go-side recomputation (duplicates C++ logic). Governs R22.
- KTD4. Structured diagnostics contract: `{severity, path, message, blockId?}` objects replace stderr-prose for verify failures and compile/parse errors, new `error.code`-style `ApiError` enrichment only where cheap (413 estimate numbers, 400 field path from Go's own validator). C++ `verify_schematic` gains a structured sibling; CLI emits diagnostics as JSON lines on a new `--diagnostics-json` stderr mode or a trailing record — implementer picks the least invasive in U8 design notes, contract shapes are pinned here. Governs R17, R21.
- KTD5. Editor decomposition before features: extract `useRunFlow`, `usePlaybackTimer`, `useEditorStorage`, `useUndo`, and `ScheduleEditor` from the 2,200-line component, memoize day-index/stacks/grid derivations (build once per events array), virtualize or day-group-cap the events dialog. No behavior change in U1; later units build on the seams. Governs perf Success Criteria only (R25-R27 are owned by U10/U2 respectively).
- KTD6. In-place editing via the existing `PartFields` form inside `BlockInspector` (apply-on-change through the same model-update path templates use), template CRUD as model-level operations in sim-view (testable without DOM), and `PartEditor` following `inspectedBlockId`. Machine-type switching preserves parts whose type still fits the new machine kind; incompatible parts are kept but flagged, never silently discarded. Governs R1-R4.
- KTD7. Schedule surface is a dedicated panel (palette tab / inspector-adjacent section, not generic Settings), sharing `isScheduleValid` as the single validator; numeric fields are text-backed locally so empty means "omitted/default" (never `Number("")===0`); block deletion cascades to calendars in sim-view model ops (one place that both editor and tests exercise). Governs R6-R8.
- KTD8. Run visuals: snapshot remains the grid's source of truth; intraday events become *day-scoped overlays* (badges/counts/detail lists for that day), never a second derivation of state. Stock renders as fill-vs-capacity on the block face; WIP markers carry full job detail; day-to-day marker interpolation is cosmetic only (positions lerped between snapshot days during playback, state always from snapshots). Governs R9-R13.
- KTD9. Backend contract changes land in lockstep (C++ serializer/producer, Go validators, OpenAPI, TS validators/consumers in the same landing, per KTD3 atomicity). Compatibility honesty: the estimate endpoint is purely additive, but `run_summary` (new stream record) and structured diagnostics (object errors replacing strings) are **breaking for strict external consumers** pinned to current shapes — no versioning shim is planned (local demo API, in-repo consumers land together); release notes/OpenAPI descriptions must call the shape change out rather than labeling it "additive." The estimate endpoint reuses `simrunner.EstimateOutputBytes` (no formula duplication in TS). Governs R21-R24.

### High-Level Technical Design

Target experience map (levels per KTD1):

```mermaid
flowchart TB
  L1["Level 1 · Overview strip<br/>orders due/completed/late · top exceptions today · budget meter"] --> L2
  L2["Level 2 · Operating display<br/>grid by day: stock fills, status, WIP markers, alert badges<br/>+ day timeline / run bar"] --> L3
  L3["Level 3 · Day & block detail<br/>inspector day state · today's events · job detail · orders board row"] --> L4
  L4["Level 4 · Support<br/>full event log (grouped, filterable) · raw JSON · diagnostics list"]
  L2 -.->|same day index| ST["Stacks small multiples<br/>per-buffer panels + capacity lines"]
```

```mermaid
flowchart LR
  EV["events[] + day_snapshots<br/>(already validated)"] --> DER["sim-view derivations<br/>day index · stacks · orders<br/>scrap · utilization · stock-outs"]
  SUM["run_summary record<br/>(U8, when present)"] --> DER
  DER --> GRID["Grid overlays<br/>badges · fills · WIP"]
  DER --> BOARD["Orders board · KPI strip"]
  DER --> CHART["Small-multiples stacks"]
  DER --> INSP["Inspector day detail"]
```

### Assumptions

- Single-user local demo remains the deployment shape; no account/persistence work.
- Playback at 1 day/sec (4 days/sec max) remains the right default; interpolation between days is cosmetic.
- Orbit import follows the audit-branch seams (injected storage/fetch); this plan keeps defaults identical so the demo shell needs no changes beyond endpoint wiring.

### Risks and Dependencies

| Risk | Impact | Mitigation |
|---|---|---|
| God-component decomposition churn breaks subtle editor flows (undo, storage fallback, W-INJ seams) | Regressions in daily-driver interactions | U1 is behavior-preserving with existing tests as characterization; hooks extracted one at a time |
| KPI summary record changes stream shape mid-flight | Lockstep breakage if a layer lags | Single-unit lockstep (U8) with shared fixtures; TS prefers summary, falls back to derivations |
| Over-visualizing intraday events reintroduces double-counting (deltas vs snapshots) | Wrong stacks/totals | KTD8: snapshots are sole state source; intraday kinds are badges/counts only, pinned by tests mirroring the U9 no-double-count rule |
| Schedule panel complexity explodes (orders/calendars CRUD) | U4 stalls | Reuse PartFields-style form patterns; per-field errors from the existing single validator (KTD7) |
| Performance work traded against feature speed | 50 ms tick jank returns at 365 days | U1 memoization first; U11 re-measures derivation counts/scrub cost |

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Editor decomposition + derivation memoization | `factory-simulation-editor.tsx`, new `simulation-ui` hooks, `sim-view/src/daily-state.ts` | — |
| U2 | Design system: tokens, status language, small-multiples stacks | `simulation-ui` (grid/run-bar/stacks-chart/inspectors), `apps/web/app/globals.css` | U1 |
| U3 | In-place editing completeness | `sim-view/src/simulation-model.ts`, `block-inspector.tsx`, `part-editor.tsx`, `factory-simulation-editor.tsx` | U1 |
| U4 | Schedule panel + calendar cascade fix | `sim-view/src/{simulation-model,editor-storage,schematic}.ts`, `factory-simulation-editor.tsx`, `block-inspector.tsx` | U3 |
| U5 | Grid run visuals: stock fills, alert badges, WIP detail | `sim-view/src/daily-state.ts`, `simulation-grid.tsx` | U2 |
| U6 | Results layer (client-derived) + Viewing mode data | `sim-view/src/daily-state.ts` (+ analytics module), `factory-simulation-editor.tsx`, new results components | U5 |
| U7 | Run-flow robustness (frontend) | `factory-simulation-editor.tsx`, `simulation-run-bar.tsx`, `sim-view/src/run-events.ts` | U6 |
| U8 | Backend contracts: diagnostics, run_summary, estimate, alignment (lands atomically with U9's TS validators) | `core/src/api/*`, `core/cli/*`, `backend/internal/*`, `backend/openapi.yaml`, `frontend/packages/sim-view/src/run-events.ts` | U6 (design) |
| U9 | Consume backend contracts: KPI summary, budget meter, clickable diagnostics (same landing as U8) | `sim-view`, `simulation-ui` | U6, U8 |
| U10 | Keyboard, touch, responsive, dialog focus | `simulation-grid.tsx`, `simulation-run-bar.tsx`, dialogs, `simulation-frame.tsx`, `apps/web/app/*` | U2, U5 |
| U11 | E2E, docs, final audit pass | `apps/web/e2e/*`, `README.md`, `AGENTS.md`, `docs/architecture.md` | U1-U10 |

### U1. Editor decomposition and derivation memoization

- **Goal:** Break the 2,200-line editor into tested hooks/components and stop per-tick re-derivation, with zero behavior change.
- **Requirements:** Success Criteria (scrub cost) only — no R-ID owned here.
- **Dependencies:** none.
- **Files:** `frontend/packages/simulation-ui/src/simulation/factory-simulation-editor.tsx` (split), new `frontend/packages/simulation-ui/src/simulation/hooks/use-run-flow.ts`, `use-playback-timer.ts`, `use-editor-storage.ts`, `use-undo.ts` (names indicative), `frontend/packages/sim-view/src/daily-state.ts` (memoized index API: build once per events identity), `frontend/packages/sim-view/src/run-events.ts` (avoid triple array copies where safe).
- **Approach:** Characterization first — existing suites (65 + 7) are the safety net; extract storage load/save, run orchestration, playback timer, and undo mechanically; memoize `buildDayIndex`/`getStacksOverTime`/grid derivation per events-array identity (`useMemo` at call sites, WeakMap-style cache in sim-view if cleaner); keep W-INJ seams (`storage`/`fetchFn`) as the only platform touchpoints inside hooks.
- **Test scenarios:**
  - All existing sim-view/simulation-ui tests pass unmodified (behavior-preservation pin).
  - Derivation-count test: repeated `getSnapshotAtDay`/`getStacksOverTime` on the same events reference does not rebuild the index (spy/counter in sim-view test).
  - Storage hook: injected fake storage round-trips a design; corrupt storage falls back to sample with message (existing behaviors, now hook-level).
- **Verification:** `pnpm test` + `pnpm typecheck` green; editor file measurably smaller, no new `window.`/direct `fetch(` outside hooks/adapters (grep audit in report).

### U2. Design system: tokens, status language, stacks small multiples

- **Goal:** One visual language across the package: design tokens with real `dark:` variants inside simulation-ui, status conveyed by icon+label+color, and the stacks chart rebuilt as small multiples.
- **Requirements:** R9, R13, R27.
- **Dependencies:** U1.
- **Files:** `frontend/packages/simulation-ui/src/simulation/stacks-chart.tsx` (rebuild), `simulation-grid.tsx` (status faces), `block-inspector.tsx`, `simulation-run-bar.tsx`, `simulation-frame.tsx`, new `frontend/packages/simulation-ui/src/styles/tokens.css` (package-shipped token stylesheet) + `frontend/packages/simulation-ui/package.json` (export `./tokens.css` subpath), `frontend/apps/web/app/globals.css` (import package tokens, remove override hack), `frontend/apps/web/app/layout.tsx` if theme wiring needs it.
- **Approach:** The built package ships JS only, so `dark:` utilities alone generate nothing for consumers: ship `tokens.css` as an exported package subpath defining design-token CSS variables under `:root` and `[data-theme='dark']` (the data-theme convention `simulation-frame` already sets); components reference tokens via var-backed utilities and in-package `dark:` variants the consumer enables by importing the stylesheet; the demo imports it next to its existing dist `@source` scanning and deletes the globals.css override layer. Token audit of hardcoded hex/Tailwind neutrals → those variables; status system (idle/busy/down/off_shift + warning/error) as shared component bits; stacks chart per Few/Datawrapper guidance: one panel per (buffer,item), shared day axis with intermediate ticks, capacity line where a buffer part exists, shared-scale default with per-panel scale when magnitudes differ by >10× (label axis), hover crosshair synced to playback day, keyboard-focusable seek, legend isolate-on-hover; lazy-load chart + events dialog in the demo shell via dynamic import per Next 16 guidance (library stays framework-agnostic: `React.lazy` inside simulation-ui, `next/dynamic` only in apps/web if needed).
- **Test scenarios:**
  - Small-multiples derivation: series split per buffer/item, capacity line data present when buffer part exists, shared-axis ticks count scales with horizon (365 → monthly-ish ticks, not just min/max).
  - Status mapping unit: every snapshot status maps to icon+label+class (no color-only states).
  - Package exports `./tokens.css`; demo globals imports it and the old override rules are deleted with dark mode still applying (manual/recorded check).
  - Existing suites green; typecheck green.
- **Verification:** `pnpm test` + `pnpm typecheck`; visual check via dev server screenshot done by coordinator/user (no browser tooling in CI here — record manual check).

### U3. In-place editing completeness

- **Goal:** Every field editable where the object lives; templates manageable; no silent discards.
- **Requirements:** R1-R5.
- **Dependencies:** U1.
- **Files:** `frontend/packages/sim-view/src/simulation-model.ts` (template rename/delete ops, machine-type switch preserving compatible parts, position/id update + wire-endpoint ops cascading wires/calendars with rejection reasons, full model+schedule history ops), `frontend/packages/simulation-ui/src/simulation/block-inspector.tsx` (inline `PartFields`, position/id inputs, visible validation), `part-editor.tsx` (follow inspected block; parts tab actions), `simulation-grid.tsx` (drag-from-handle wiring coexisting with pan/block-drag pointer capture and right-click flow), `factory-simulation-editor.tsx` (palette wiring, feedback for occupied/duplicate failures).
- **Approach:** Reuse the existing `PartFields` form (currently only in new-part creation) inside the inspector's assigned-parts editor, applying through the same model-update path as templates; template rename/delete as sim-view ops with tests; machine-type switch keeps parts whose type fits the new kind (source/processor/buffer/sink kinds per existing block-type mapping) and flags the rest; empty-name and invalid numeric inputs show inline errors instead of snapping back. Drag wiring: pointer-down on a block handle starts a connect drag (mouse now; touch completion in U10) with live preview line, drop on target creates the wire through the existing model op (duplicate/self/occupied rejections surface messages), Esc/right-click-empty cancels — all coexisting with Space-pan and block-drag pointer capture via handle hit-testing. History redesign: replace action-token undo with full model+schedule state snapshots per edit (bounded stack), covering moves, property/part/wire edits, template ops, and clear-grid (which no longer empties the stack); redo exists; schedule-edit history entries are completed in U4 when the schedule surface lands (block-delete undo therefore also restores its calendar once U4's cascade exists). Block-id rename is a model op cascading wires, calendars, templates' references, and selection, returning rejection reasons (blank/duplicate id) instead of silent failure.
- **Test scenarios:**
  - Edit existing processor scrapPercent in place → model updated, no new template created.
  - Template rename/delete round-trips through storage; deleting a template in use by a block leaves the block's copy intact (define + pin semantics).
  - Machine-type switch preserves compatible parts, flags incompatible ones (visible list, not silent loss).
  - Occupied-cell placement and duplicate wiring surface messages (model-op result surfaced in UI test doubles where feasible; sim-view op tests pin the rejection reasons).
  - Drag-wire: handle-drag connect creates the wire; drop on invalid target (self/duplicate/empty) cancels with message; existing right-click wiring still works.
  - Undo/redo per edit kind incl. move, part edit, wire delay, and clear-grid (undo restores pre-clear model); redo re-applies.
  - Block-id rename cascades to wires and calendars; duplicate/blank id rejected with reason; undo restores original id everywhere.
  - Wire-endpoint rewire (change from/to) validates endpoints/duplicates and is undoable.
- **Verification:** `pnpm test` + `pnpm typecheck` green.

### U4. Schedule panel and calendar cascade

- **Goal:** Scheduling becomes a first-class surface; the orphan-calendar save-blocker is fixed at the model layer.
- **Requirements:** R6-R8, AE2.
- **Dependencies:** U3.
- **Files:** `frontend/packages/sim-view/src/simulation-model.ts` (deleteBlock cascades calendars; schedule patch ops), `frontend/packages/sim-view/src/editor-storage.ts` (unchanged shape), `frontend/packages/sim-view/src/schematic.ts` (envelope-aware import/export helpers), `frontend/packages/simulation-ui/src/simulation/factory-simulation-editor.tsx` (Schedule panel replacing Settings burial; mode-gated), `block-inspector.tsx` (calendar editor consistency).
- **Approach:** Dedicated schedule section (palette tab or inspector-adjacent panel — implementer's choice, one surface) with text-backed numeric fields (empty = omitted), per-field errors from `isScheduleValid`, order-item autocomplete from distinct part items, stable keys by order id, calendar overview list with per-block jump; export writes envelope-capable design files and import accepts both bare schematic and envelope (schedule restored); schedule controls disabled in Run/Viewing (Settings gear respects mode).
- **Test scenarios:**
  - AE2: delete block with calendar → schedule valid, save/run unblocked (sim-view test).
  - Round-trip: design with orders+calendars → export → import → schedule identical; bare schematic import still works (schedule undefined).
  - Clearing horizon/seed fields → omitted in run request (defaults apply), not 0.
  - Invalid order row shows field error and blocks run with that message (component-level via extracted ScheduleEditor tests if harness allows; otherwise sim-view validation tests + manual record).
- **Verification:** `pnpm test` + `pnpm typecheck`; live smoke: schedule with orders+calendar runs 200 simulator (record).

### U5. Grid run visuals

- **Goal:** The operating display shows stock, exceptions, and work-in-progress legibly at a glance, snapshot-driven with intraday overlays.
- **Requirements:** R9-R11, AE3.
- **Dependencies:** U2.
- **Files:** `frontend/packages/sim-view/src/daily-state.ts` (per-day event aggregates: stock_outs, scrap losses, shift/failure counts per block; job detail derivation), `frontend/packages/simulation-ui/src/simulation/simulation-grid.tsx` (fills, badges, markers, interpolation).
- **Approach:** Per KTD8: block face gains buffer fill bar (level/capacity, capacity from buffer part or synthesized-buffer note), job-count badge, and exception badges with counts for the *current* day (stock_out shortfall total, scrap count, off-shift/down state); WIP markers show job tooltip with order/next_step/quantity and distinct offsets per job (no repeated total-count badge); unresolved snapshot references (location not a block in current model) render a warning marker instead of dropping. No intra-day interpolation (deferred per Scope Boundaries): markers are truthful to the day unit.
- **Test scenarios:**
  - Day aggregates: fixture events → per-block/day stock_out count + shortfall, scrap good/scrap totals match event sums.
  - Marker derivation: two jobs same block different orders → two distinct marker descriptors with correct order ids.
  - Unresolved location → warning descriptor, not silent drop.
  - Legacy demo path unchanged (existing tests).
- **Verification:** `pnpm test` + `pnpm typecheck`.

### U6. Results layer (client-derived) and Viewing mode

- **Goal:** Users see verdicts — orders, yield, utilization, stock-outs, WIP — without opening raw logs; Viewing mode shows run data.
- **Requirements:** R14-R17 (client half), F1/F2, AE4.
- **Dependencies:** U5.
- **Files:** new `frontend/packages/sim-view/src/analytics.ts` (pure aggregations), `frontend/packages/simulation-ui/src/simulation/` (orders board + KPI strip components), `factory-simulation-editor.tsx` (pass playback into Viewing; results surface placement per KTD1 Level 1/3), `daily-state.ts` (shared day index consumption), tests in sim-view.
- **Approach:** Derive from retained events+snapshots: orders board (schedule orders + push volume; fulfilled from `order_completed`, late flags, cancelled if ever emitted), scrap/yield totals and per-processor rates, utilization/downtime/off-shift day fractions from snapshot resource statuses, stock-out counts/shortfall sums, WIP-per-day series (snapshot jobs count), completions/day; warmup window filter (requester knows scenario). Overview strip (Level 1) shows headline numbers + top exception counts for current day; board is Level 3 detail. Viewing mode receives the same playback/snapshot wiring as Running (fix gating) but stays read-only.
- **Test scenarios:**
  - AE4: fixture stream → board rows match events exactly (quantities, late flags, push totals).
  - Warmup filter: aggregates with warmup=10 exclude days <10 (hand-checked fixture).
  - Utilization: snapshot status sequence → busy/down/off fractions sum to 1 per resource.
  - Demo stream (no snapshots): board shows event-derived rows only, no fabricated aggregates.
- **Verification:** `pnpm test` + `pnpm typecheck`.

### U7. Run-flow robustness (frontend)

- **Goal:** Every failure path is specific, cancellable, and recoverable without re-running needlessly.
- **Requirements:** R12, R18-R20, AE6.
- **Dependencies:** U6.
- **Files:** `factory-simulation-editor.tsx` (run flow), `simulation-run-bar.tsx` (speed/day labels), `run-events.ts` (result parsing for 422 bodies is UI-side; no contract change).
- **Approach:** Status-aware error mapping table (400 specific message, 401 n/a, 403/503 hints retained, 413 guidance + horizon suggestion, 422 `errors[]` list rendered as list with interim name-based block linking buttons when a unique block name matches, 500 stderr text shown untruncated in an expandable panel); `AbortController` wired through `fetchFn` for verify/run with Cancel button during flight (Go already cancels CLI on context cancel); result cache keyed by schematic+scenario JSON hash — re-entering Run with identical design replays without requests (explicit "Re-run" action bypasses cache); speed labels become "1 day/s" etc.; slider max and day label share one denominator (last snapshot day when snapshots exist); save-path diagnostics untruncated (panel, not 40-char slot). Health honesty (R20): health-check copy distinguishes "API reachable" (liveness) from CLI configuration, and a 503 at run/verify time renders as "API reachable but simulator CLI not configured" rather than a generic failure; demo labeling/badge behavior from U1 is regression-pinned (AE6) and simulator runs get a neutral positive provenance label in the same slot.
- **Test scenarios:**
  - Error-mapping unit tests per status (fake fetchFn): 413 guidance contains budget hint; run-422 renders each `errors[]` entry; network failure keeps hint.
  - Cache: identical second Run issues no new fetch (fetchFn spy); changed design re-runs.
  - Abort: cancel during flight surfaces as cancelled, mode state consistent (hook-level tests).
  - Health 204 + run 503 renders the distinct CLI-unconfigured message; demo fixture retains badge, simulator fixture shows positive provenance (AE6).
- **Verification:** `pnpm test` + `pnpm typecheck`.

### U8. Backend contracts: structured diagnostics, run_summary, estimate, alignment

- **Goal:** Close the three wire gaps (diagnostics structure, KPIs/metadata, estimate) and two validation mismatches, in lockstep.
- **Requirements:** R21-R24.
- **Dependencies:** U6 client-derivation design (for twin-surface parity); lands atomically with U9's TS validators/consumers — never ahead of them.
- **Files:** `core/src/api/verify.cpp` + `core/include/factory/api/verify.hpp` (structured diagnostics alongside/beside string API), `core/src/api/serialize.cpp` (summary record serializer), `core/cli/main.cpp` (finish() + trailing summary record; JSON diagnostics mode), `backend/internal/simdomain/events.go` (summary composite validation), `backend/internal/simrunner/*` (estimate endpoint support), `backend/main.go` (route + error mapping), `backend/openapi.yaml`, tests in all three suites.
- **Approach:** Per KTD3/KTD4/KTD9, landing atomically with U9's TS validators/consumers in the same commit: CLI run ends with one `run_summary` NDJSON record `{kpis:{...}, meta:{seed,horizonDays,warmupDays,eventsProcessed,modelHash,scenarioHash}}` (exact keys pinned in code+OpenAPI). The CLI must flip its simulation options to `compute_kpis=true` (keeping `keep_log=false` and the streaming sink, then calling `finish()`) — without that flip the summary validates but carries empty KPI lists. Verify/compile diagnostics become structured objects `{severity,path,message,blockId?}` (verify.cpp gains block-id attribution where it already knows the block; CLI `--verify` keeps human stdout summary for compat); Go parses structured diagnostics from CLI (new flag or stderr JSON lines — implementer's documented choice) and returns them in `errors[]` objects. Pinned error mapping: CLI exit-2 compile/parse diagnostics for a Go-accepted request surface as **422 structured errors** (same shape as verify failures), fixing today's opaque-500 masking; Go-detected request-shape violations stay 400. `POST /api/v1/runs/estimate` (pinned path) returns `{estimatedBytes, budgetBytes}` without executing, and its path is added to the Go CORS OPTIONS allowlist in `backend/main.go` in this same unit (browser preflight would otherwise 405). Go rejects `priority` outside int32 and calendars on blocks without a processor resource with 400 (CLI keeps exit 2 backstop); `library_version` populated or dropped from meta (pick one, document).
- **Test scenarios:**
  - Golden stream now ends with exactly one `run_summary`; hash re-pin documented (stream shape changed intentionally).
  - Verify failure returns structured errors with correct blockId for a named-block fixture; run-422 passthrough likewise.
  - Estimate endpoint numbers match `EstimateOutputBytes` for fixtures (incl. the huge-quantity case from U8 tests).
  - Estimate path CORS: `OPTIONS /api/v1/runs/estimate` with allowed Origin returns 204 with allow-methods/headers (httptest), plus a POST smoke through the real handler.
  - KPI values, not just shape: C++ test asserts a fixture stream's `run_summary` values (orders completed/late, one resource utilization/downtime, one buffer mean/max) equal `compute_kpis(model, log, warmup, horizon)` ground truth for the same inputs.
  - CLI compile diagnostic for a Go-accepted request surfaces as 422 structured errors (not 500) end to end.
  - 400s: priority 2^31, calendar on source-only block.
  - Existing suites green (contract fixtures updated in same commit).
- **Verification:** `ctest`, `go test ./...`, plus live smoke: run with horizon 5 → trailing summary validates in Go; verify failure → structured 422.

### U9. Consume backend contracts in the UI

- **Goal:** Backend KPIs replace/augment client derivations behind the same surfaces; budget meter and clickable diagnostics go live.
- **Requirements:** R17, R18, R22, R23, AE5.
- **Dependencies:** U6, U8.
- **Files:** `frontend/packages/sim-view/src/run-events.ts` (summary record validation), `analytics.ts` (prefer summary KPIs, fall back to derivations; reconciliation test), `simulation-ui` (budget meter in run bar/schedule panel, diagnostics list with block links, KPI strip fed by summary).
- **Approach:** Debounced estimate call on schedule/design change (and before Run) driving the budget meter (green <50%, amber <85%, red ≥100% with the numeric estimate); diagnostics entries link by `blockId` to inspection (select + highlight block); summary KPIs override client aggregates tile-by-tile with a "backend-computed (post-warmup)" affordance; client derivations remain for demo streams and per-day series (summary is whole-window only).
- **Test scenarios:**
  - Summary present → board/tiles show summary values; absent (demo) → derivations (both pinned).
  - Diagnostics click-path: structured entry with blockId selects that block (component/hook test or model-level pin).
  - Budget meter thresholds at 50/85/100% of budget (pure function tests).
- **Verification:** `pnpm test` + `pnpm typecheck`; live smoke with U8 backend (record).

### U10. Keyboard, touch, responsive, dialog focus

- **Goal:** Full parity without a mouse; usable on small screens; dialogs behave.
- **Requirements:** R25, R26.
- **Dependencies:** U2, U5.
- **Files:** `simulation-grid.tsx` (keyboard placement/wiring/nudge/delete, focus-visible inspector sync, touch wire mode), `simulation-run-bar.tsx` (playback shortcuts, dialog focus trap/return), `stacks-chart.tsx` (keyboard seek), `simulation-frame.tsx` + `apps/web/app/page.tsx` (responsive mins removed, breakpoints), `factory-simulation-editor.tsx` (shortcut map, sample-confirm focus handling).
- **Approach:** Grid surface becomes a focusable application region with roving block focus (focus drives inspector, replacing hover-only); arrows move focus/nudge in move mode, Enter wires from focused source, Delete removes selection, `[`/`]` or ←/→ step days when run bar focused (document shortcuts in a help popover); touch: tap-arm then tap-target wiring when handle-drag unavailable; dialogs use native `<dialog>` semantics with trap + return-focus; layout collapses inspector/palette into overlays under breakpoints instead of min-width scrolling.
- **Test scenarios:**
  - Keyboard model ops at sim-view/editor-hook level where extractable in U1 (placement/wiring/nudge are model ops — pin there).
  - Focus-return helper unit test; aria-live regions scoped to announcements only (grep audit in report).
  - Existing suites green.
- **Verification:** `pnpm test` + `pnpm typecheck`; manual keyboard-only pass recorded (coordinator/userplay-check if tooling allows).

### U11. E2E, docs, and final audit pass

- **Goal:** Lock the overhaul in with end-to-end coverage and honest docs.
- **Requirements:** Success Criteria.
- **Dependencies:** U1-U10.
- **Files:** `frontend/apps/web/e2e/smoke.spec.ts` (extend: schedule set → run → day seek asserts grid badge → stacks dialog → orders board; keyboard smoke for play/day-step), `README.md`, `AGENTS.md`, `docs/architecture.md` (frontend section refresh only).
- **Approach:** E2E stays server-assumed (existing config); add derivation-count or scrub-responsiveness sanity only if stable (prefer deterministic assertions over timing). Docs: describe new surfaces, budget meter, summary record, keyboard map briefly; AGENTS contracts updated (summary record, estimate endpoint, structured diagnostics).
- **Test scenarios:**
  - Playwright: full golden path incl. AE3 badge assertion and AE5 budget visibility (list-only verification acceptable if browsers unavailable — record precisely what ran).
  - `make test` equivalent documented invocation green (with the known local pnpm-shim PATH workaround noted, not hacked around).
- **Verification:** as listed in Verification Contract; report actuals.

---

## Verification Contract

| Check | Command | Proves |
|---|---|---|
| Frontend tests | `cd frontend && pnpm test` (direct-pnpm PATH on this machine) | sim-view derivations/validators, schedule ops, component-adjacent units |
| Types | `cd frontend && pnpm typecheck` | Cross-package contract incl. summary record |
| Go tests (U8/U9) | `cd backend && go test ./...` | Estimate endpoint, diagnostics, summary validation |
| C++ tests (U8) | `ctest --test-dir core/build --output-on-failure` | Structured diagnostics, summary serializer, golden re-pin |
| Live smoke | API + CLI horizon-5 run; verify-failure fixture; `OPTIONS` preflight + POST on `/api/v1/runs/estimate` with Origin | End-to-end contracts incl. browser CORS for the estimate endpoint (record outputs) |
| E2E | Playwright smoke (servers running) | Golden path incl. day seek/stacks/orders |

## Definition of Done

- R1-R27 each traced to a unit test or a recorded manual/emulated check; AE1-AE6 pinned.
- No unit lands a contract change in fewer than all applicable implementations (KTD9); shared fixtures updated same-commit.
- Demo (snapshot-less) streams still render coherently and labeled (AE6) after every visual change.
- Docs (`README.md`, `AGENTS.md`, `docs/architecture.md` frontend section) match shipped behavior; abandoned-attempt code removed, not left in diffs.

## Open Questions

None blocking. Defaults chosen above, flagged for confirmation at review:

- Schedule surface placement: dedicated palette tab vs inspector-adjacent panel (U4 implementer picks one; both satisfy R6).
- Summary delivery: trailing NDJSON record (chosen, KTD3) vs `RunResult.summary` field — record keeps one stream and ordering guarantees; revisit only if Orbit import prefers fields.
- Day-to-day marker interpolation: deferred per Scope Boundaries (day-stepped markers are truthful to the day unit); revisit only on observed user need, UI-only.
- Minimap: deferred per Scope Boundaries (not needed at current grid scale) unless grid sizes in practice demand it.
