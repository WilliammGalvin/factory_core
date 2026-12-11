---
title: Deterministic Day-Based Factory Simulation - Plan
type: feat
date: 2026-12-11
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Deterministic Day-Based Factory Simulation - Plan

## Goal Capsule

- **Objective:** A user designs blocks, parts, and connections in the editor, runs a deterministic simulation whose unit of time is one day, and inspects factory state day by day — buffer stacks, resource status, and work in progress over the whole horizon — with the C++ CLI as the actual simulation engine.
- **Means:** Two-stage compilation (schematic -> `factory_def`/`scenario` -> kernel blocks on the existing deterministic `sim::kernel`), a day-driver loop in `factory::simulation`, `day_snapshot` events, and lockstep contract updates across C++, Go, OpenAPI, and TypeScript (KTD2, KTD4, KTD7).
- **Authority:** The user's stated design (day unit, blocks as the central customizable unit, relationships, schedules, daily inspection, stacks over time) outranks existing conventions; the duplicated schematic contract (`backend/openapi.yaml`, `backend/main.go`, `frontend/packages/sim-view/src/schematic.ts`, `core/src/api/schematic.cpp`) outranks convenience; audit findings outrank assumptions.
- **Execution profile:** One branch, units landed sequentially as independent commits in dependency order. Foundations (honesty, CLI hardening) first because the project is at its capstone midpoint; the simulator is the centerpiece, not an optional phase.
- **Stop conditions:** Stop and re-plan if the determinism golden test cannot be made green without wall-clock or unordered-iteration dependence, or if a contract change cannot land in all four implementations in the same unit.

---

## Product Contract

### Summary

Finish the simulation core that the current stack already declares but does not execute: blocks customized into factory pieces (source, processor, buffer, sink), connections as material relationships, per-day schedules driving execution, daily snapshots as the inspectable state, and buffer stacks over time as the headline visualization.

### Problem Frame

The editor, validators, and playback are real, but the simulation they present is not: `core/src/api/simulator.cpp` is all stubs, the discrete-event kernel has no blocks, `core/src/engine/` (compile/recorder/RNG) is five empty files in no build target, and the Go backend synthesizes a fixed demo cycle when the CLI emits nothing (`backend/main.go:174-180,603-803`), presented to users as a completed run. The declarative model for the intended design already exists — `scenario{horizon, warmup, seed}` (`core/include/factory/model/scenario.hpp:34-48`), calendars and failure models (`core/include/factory/model/factory_def.hpp:36-61`), orders and scheduled commands (`orders.hpp`, `commands.hpp`), `snapshot{buffers, resources, jobs}` (`snapshot.hpp:33-39`), and `run_report{log, snapshots, kpis}` (`report.hpp:34-40`) — so the remaining work is behavioral, not conceptual. At the capstone midpoint there is runway to close this properly rather than polish the demo around the gap.

### Key Decisions

- Day is the unit of time, schedules drive each day, and state is inspected per day (session-settled: user-directed — chosen over intra-day tick simulation: the stated design targets daily planning questions, and day granularity is what makes 365-day horizons cheap).
- Blocks are the central customizable unit; parts specialize a block; connections are the only inter-block relationships (session-settled: user-directed — chosen over a free-form node graph: the schematic contract already encodes exactly this).
- Determinism is a hard requirement: identical schematic, scenario, and seed produce byte-identical event streams (session-settled: user-directed — chosen over best-effort reproducibility: the defense will re-run the demo).

### Requirements

**Time and execution**

- R1. The simulation clock advances in whole days; a run covers an explicit horizon in days with an optional warmup excluded from KPIs.
- R2. Identical inputs (schematic, scenario, seed) produce identical NDJSON event streams, including sequence numbers and daily snapshots.
- R3. Each day executes in fixed phases: scheduled commands and shift changes, faults, completions, arrivals/emissions, then pulls and consumption.

**Blocks, pieces, relationships**

- R4. Each enabled schematic block compiles to one kernel block holding its parts' state; disabled blocks do not participate.
- R5. A source part emits its item in `quantityPerCycle` units every `intervalTicks` days (day counts on the wire, per KTD1).
- R6. A processor part consumes `inputItem`, occupies the block for `processingTicks` days, applies `scrapPercent` deterministically, and produces `outputItem`.
- R7. A buffer part holds stock up to `capacity`, starting at `initialStock`; excess stays in the producing block's pending queue (never dropped), and `stock_out` signals only unmet processor or sink demand.
- R8. A sink part consumes up to `quantityPerCycle` units of its item per day and completes orders against them.
- R9. A connection transports items from the producing block to the accepting block with a delay of `delayTicks` days, directed, mirroring the material-flow rules `verify_schematic` already enforces.

**Schedules**

- R10. A scenario supplies the horizon, seed, warmup, optional per-day order releases, and optional per-resource working calendars; defaults make the sample schematic runnable with no scenario at all.
- R11. Resources are on shift only on their scheduled days; off-shift resources neither start nor process work, and emit `resource_shift`/`off_shift` state.

**Daily state and stacks**

- R12. Every simulated day produces exactly one daily snapshot carrying per-buffer levels, per-resource status and current job, and work-in-progress locations and quantities.
- R13. Stacks over time (per buffer/item level by day) derive from daily snapshots only — never by summing intra-day deltas.
- R14. KPIs (throughput, cycle time, utilization, buffer mean/max level, late and stockout counts) compute over the post-warmup window from the recorded log and snapshots.

**Contracts and honesty**

- R15. Run responses state event provenance (`simulator` vs `demo`); synthetic events are labeled in the API response and in the UI wherever they play back.
- R16. A schematic that fails material-flow verification cannot complete a run: run mode verifies first and surfaces diagnostics as a client error, not a fabricated cycle.
- R17. Every contract change lands in all applicable implementations in the same unit: C++ model/parser/serializer, Go validator and handlers, `backend/openapi.yaml`, and the TypeScript schematic/event/playback types, with the shared fixtures updated.

**Performance and memory**

- R18. A 365-day run of the sample factory completes within the budgets in Success Criteria, with event emission streaming rather than retaining the full log in the CLI process.
- R19. Long horizons fail predictably: estimated output/input size is checked before execution, and exceeding limits returns a clear client error instead of a truncated stream.

### Actors

- A1. The designer/operator: builds the schematic, supplies schedule inputs, runs the simulation, inspects days and stacks.
- A2. The Go API consumer (the frontend): validates, forwards, and renders; never interprets simulation semantics beyond documented event/snapshot shapes.

### Key Flows

- F1. Design to simulation
  - **Trigger:** User switches to Run mode with a valid schematic.
  - **Actors:** A1, A2, C++ CLI
  - **Steps:** Editor verifies, then posts schematic plus scenario; Go validates and forwards to the CLI; the CLI compiles and runs day by day, streaming NDJSON events including one `day_snapshot` per day; Go validates the stream and returns it with `source: "simulator"`.
  - **Outcome:** Playback scrubs by day; the grid, inspector, and stacks chart all read the same day-indexed state.

- F2. Day inspection
  - **Trigger:** User seeks to day *d* during playback.
  - **Actors:** A1
  - **Steps:** Playback time snaps to day *d*; sim-view derives that day's snapshot (levels, statuses, WIP) from the indexed snapshots; grid and inspector render it; the stacks chart cursor sits at *d*.
  - **Outcome:** One state, three views, no re-derivation from intra-day events.

### Acceptance Examples

- AE1. Given the sample schematic and seed 1, when the simulation runs twice, then both NDJSON streams are byte-identical (Covers F1, R2).
- AE2. Given a source -> processor -> sink line with a buffer, when it runs 30 days, then the processor's output buffer stack rises on processing days and the sink drains it, visible in the stacks chart (Covers R5-R9, R12-R13).
- AE3. Given a block set off shift on day 5, when day 5 executes, then its resource snapshot is `off_shift` and no step starts on it that day (Covers R3, R11).
- AE4. Given a schematic with no route from source to sink, when a run is requested, then the response is a verification client error and no events are fabricated (Covers R16).
- AE5. Given the CLI path unset, when `/healthz` is called, then liveness succeeds but run/verify report unavailability honestly (Covers R15).

### Success Criteria

- Determinism: the golden-stream test (AE1) passes in `ctest`, `go test`, and the TypeScript suite against the same fixture.
- Performance budget (to be pinned by measurement in U11, then enforced): a 365-day run of the three-block sample factory completes in under 2 seconds of CLI time and under 64 MB resident memory on the development machine.
- Demo integrity: with `make run`, Load sample -> Run -> Play shows simulator events labeled as such, and disconnecting the CLI shows verify/run errors inline instead of bouncing silently.

### Scope Boundaries

In scope: the compiler, kernel blocks, day driver, scenarios/schedules on the wire, `day_snapshot` contract, Go/TS lockstep changes, day-view frontend, schedule editing, tests and docs alignment.

#### Deferred to Follow-Up Work

- Renaming `*Ticks` / `capacityPerMinute` wire fields to day-denominated names (needs a schemaVersion 2.0 decision; v1.0 names are frozen by KTD1).
- Stochastic demand arrivals, breakdown/failure distributions, and parallel replications — types exist, but constant-duration deterministic behavior ships first.
- Production deployment hardening (auth, rate limiting, server-side persistence) — the local demo architecture is unchanged.

#### Outside this product's identity

- Intra-day (sub-day) scheduling resolution — explicitly rejected by the day-unit decision.
- Multi-user collaboration, accounts, and a database-backed design store.

### Sources

- `AGENTS.md` (layout, commands, contracts), `README.md:88-137` (current run/verify/CLI behavior), `backend/openapi.yaml` (event and schematic schemas).
- `core/include/factory/model/{scenario,snapshot,log,orders,policy,distribution,kpi,report,commands,factory_def,schematic}.hpp`; `core/src/kernel/{kernel,event,event_queue,priority,block,context}.hpp`; `core/src/api/simulator.cpp` (stub), `core/src/engine/*` (empty).
- Research (Exa): SimPy time-and-scheduling guidance (heap event queue with strictly increasing sequence tie-break; single-threaded deterministic processing), Salabim distribution seeding (default fixed seed, reproducible by default), Cimba background (single-threaded event queue, state changes only at event times; event allocation cost), event-buffer allocator results (event buffer allocation/deallocation is a hot cost in DES kernels — favor trivially-copyable value events, which `core/src/kernel/event.hpp:21-53` already does), and calendar-based factory simulation (per-resource shift/down/holiday calendars with precedence; daily WIP snapshot decision support).

---

## Planning Contract

### Key Technical Decisions

- KTD1. One tick equals one day. `time::tick` stays `int64`; add `day` to `time_unit` for honesty, semantics unchanged. Wire field names (`intervalTicks`, `processingTicks`, `delayTicks`, `capacityPerMinute`) are frozen at schemaVersion 1.0 and documented as day counts; UI labels read "days". Governs R1, R5-R9.
- KTD2. Two-stage compilation in the empty `core/src/engine/` layer: `compile_schematic(schematic, scenario-options) -> {factory_def, scenario, world_spec}` where `world_spec` is the compiled bundle that `factory_def` cannot carry — per-block source/sink specs, per-day capacity gates, pending queues, and block grouping — and `compile_model(bundle) -> {kernel blocks, World, RNG streams}`, consumed by `factory::simulation` through a required bundle constructor. The plain `run(factory_def, scenario)` entry covers routings, orders, and initial state only and never sees schematic-only fields. Items and blocks are interned to indices at compile time (kernel payloads are two `uint64`s, `core/src/kernel/event.hpp:21-24`); string ids exist only at the record/serialize boundary. Governs R4-R9.
- KTD3. One kernel block per enabled schematic block, mirroring `verify_schematic`'s intra-block flow. Material-flow quantities are pinned so every implementer derives the same tables: each block keeps a per-item pending queue in the World; daily allocation order is processor pull (1 unit if idle and on shift) -> buffer (up to capacity) -> sink (up to its per-day quantity) -> outgoing transports. Transports pull only units present at the start of the day, up to the producing block's remaining daily capacity gate, taking from buffer first then pending queue, arriving after `delayTicks` days; excess stays pending and `stock_out` fires only when a processor or sink demand goes unmet. Processor completion timers run on a cancellable channel so shift-off/breakdown can cancel and reschedule the remainder via kernel generation cancellation. Job identity is pinned with the flow: one unit is one job, a processor consumes and produces 1 unit per run with a per-unit scrap draw, job ids are sequential, and the step id is the processor block id. Source-created jobs carry a standing push order `push-<item>` (no due date, no `order_completed` on consumption); sink consumption fulfils open scenario orders FIFO by `(releaseDay, order id)` per item and emits `order_completed` only when remaining reaches zero, late exactly when completion day exceeds `dueDay`. The day driver releases scenario orders on their `releaseDay`, emitting `order_released`. Governs R4-R9, R11.
- KTD4. The day loop lives in `simulation::impl`, not in a clock block: for each day, apply that day's scheduled commands, `run_until(day)`, then take `snap()`. Kernel priority order (`system < fault < completion < arrival < normal`, `core/src/kernel/priority.hpp:7-14`) defines intra-day phases. No zero-delay inter-block events (parser already enforces delays >= 1 day), avoiding the kernel tick-storm halt. Governs R1, R3, R12.
- KTD5. Determinism by construction: blocks added in schematic input order; per-(block, stream-kind) RNG streams seeded by a splitmix64-style hash of `(scenario.seed, block_index, kind)`; scrap/yield integerized to basis points and tested on raw `uint64` draws; sampled durations converted to integer days with one pinned rule (`max(1, ceil(x))`); no iteration over unordered containers (lookup only); `hash_of` uses FNV-1a over a sorted-id canonical serialization, never `std::hash`. Governs R2.
- KTD6. `capacityPerMinute` is reinterpreted as a maximum-throughput gate in units per day, carried in the compiled World (it has no `factory_def` home). It gates source emission, processor starts, and sink consumption per day. This is a documented semantic change, not a scaling by 1440. Governs R5-R8.
- KTD7. Daily state travels as a new `day_snapshot` NDJSON event (payload mirrors `snapshot.hpp`), validated in lockstep in C++ (`log_payload` variant + serializer branch), Go (composite payload kind), OpenAPI (enum + schema), and TypeScript (union + validator). The stacks chart and day inspector read snapshots only; `stock_changed` remains an intra-day log event and is never summed into stacks. Governs R12-R13, R17.
- KTD8. Provenance and verification are contract-level: `RunResult` gains an additive `source` field (`simulator` vs `demo`); the Go demo fallback fires only on an empty simulator stream and is labeled; CLI run mode verifies material flow first and exits 1 on diagnostics, which Go maps to 422. Governs R15-R16.
- KTD9. Scenario travels as an additive optional sibling in the run request with exact schemas pinned here so the four strict validators agree: `{schematic, scenario?: {horizonDays, warmupDays, seed, orders[], calendars[]}}` where `orders[]` entries are `{id, item, quantity, releaseDay, dueDay?, priority?}` with `quantity >= 1`, `0 <= releaseDay < horizonDays`, and `dueDay >= releaseDay` when present, and `calendars[]` entries are `{blockId, periodDays, windows[{startDay, endDay}]}` with `0 <= startDay < endDay <= periodDays`. Bounds: `horizonDays >= 1`, `0 <= warmupDays < horizonDays`, `seed` an integer in `0..9007199254740991`. The compiler maps `item` to `order_release.product` and `blockId` to that block resource's `calendar`; Go and the CLI reject violations (400 / exit 2) even though the editor UI also checks. The CLI accepts either a bare schematic (legacy) or the envelope on stdin. Defaults: horizon 365 days, warmup 0, seed 1, no orders, always-on calendars. Governs R10-R11, R17.
- KTD10. Memory discipline: the CLI streams records through `event_sink` and discards them after online aggregation (`keep_log=false`), retaining only the bounded snapshot series (horizon x entities) plus one integer-day cycle-time histogram (a count per whole-day duration) from which p95 is derived — never per-job samples. Go estimates output size before executing as horizon x (per-day snapshot upper bound + per-day event upper bound summed from the parts using `quantityPerCycle`, `intervalTicks`, capacity gates, processor/sink rates, and transport counts), rejects over-budget runs pre-flight, raises `maxOutputBytes` deliberately to 16 MiB, and maps capped-buffer exceedance to 413 instead of a generic 500. `queue_reserve` is sized from compiled block count. Governs R14, R18-R19.

### High-Level Technical Design

```mermaid
flowchart TB
  ED[Editor: blocks, parts, connections, schedule] --> TS[sim-view: schematic + scenario]
  TS --> GO[Go API: strict validation, provenance]
  GO -->|stdin envelope| CLI[factory_cli]
  CLI --> CMP[engine/compile: schematic -> factory_def + scenario]
  CMP --> SIM[factory::simulation day loop]
  SIM --> KB[Kernel blocks: source / processor / buffer / sink]
  KB --> REC[engine/recorder: log records, KPI accumulators]
  REC -->|NDJSON: events + day_snapshot| GO
  GO --> TS2[sim-view: daily-state derivations]
  TS2 --> GRID[Grid by day]
  TS2 --> INSP[Inspector by day]
  TS2 --> CHART[Stacks over time]
```

```mermaid
sequenceDiagram
  participant D as Day driver (impl)
  participant K as sim::kernel
  participant B as Blocks
  D->>D: apply day d commands + calendars (prio system)
  D->>K: run_until(d)
  K->>B: faults, completions, arrivals, pulls (prio order)
  B->>B: update buffers, queues, WIP
  D->>D: snap() -> day_snapshot(d), KPI accumulators updated
```

Directional pseudo-flow for one day (design guidance, not implementation specification):

```text
for day in 0 .. horizon-1:
  apply scheduled_commands at day; set resource on/off from calendars
  kernel.run_until(day)          // phases fire in priority order
  snapshot[day] = read World     // buffers, resources, jobs
  emit day_snapshot(day)         // absolute levels only
```

### Assumptions

- Default horizon is 365 days, warmup 0, seed 1; sample schematics carry no orders and always-on calendars, so push production from sources is the default behavior.
- Calendar windows are `[start, end)` offsets within `period` days; a down/off window overrides a working window when both match (precedence mirrors established calendar practice found in research).
- Order completion is counted when sink consumption fulfills an open order's remaining quantity; orders without a sink route are a verify error, not a runtime surprise.
- The `mise` pnpm shim failure seen during audit is a local environment issue; direct-pnpm invocation is the workaround until the shim is configured.

### Risks and Dependencies

| Risk | Impact | Mitigation |
|---|---|---|
| Float/libm nondeterminism in distributions and KPIs | Same seed, different streams across machines | Integerize scrap and day conversions (KTD5); KPIs accumulated in fixed order; golden-stream test pins bytes |
| Output size at 365 days exceeds Go's 1 MiB cap | Long runs truncated or cancelled mid-stream | KTD10 pre-flight size estimate; snapshot-only retention; cap raised deliberately with the estimate, not silently |
| Unordered-map iteration leaks into dispatch or snapshots | Nondeterministic ordering | Compile-order/lexicographic iteration rule (KTD5); code-review checklist in U6 |
| Exact-key validators reject new fields in one layer only | 400/500s at demo time | KTD7/KTD9 lockstep units land contract + all consumers together; shared fixtures updated in the same unit |
| Day semantics confuse existing `*Ticks` values (8 ticks silently becomes 8 days) | Sample behavior changes; committee confusion | KTD1 documents wire names as day counts; UI labels say days; demo model values reviewed in U10 |
| Scope creep into stochastic demand/failures | Second half consumed before core loop lands | Deferred list above; constant durations and fractional scrap ship first |

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Provenance + visible failures | `backend/main.go`, `backend/openapi.yaml`, `frontend/packages/sim-view/src/run-events.ts`, `factory-simulation-editor.tsx` | — |
| U2 | CLI contract hardening | `core/src/api/schematic.cpp`, `core/src/api/serialize.cpp`, `core/cli/main.cpp`, `backend/main.go` | U1 |
| U3 | RNG streams + recorder | `core/src/engine/rng.*`, `core/src/engine/recorder.*`, `core/src/CMakeLists.txt` | — |
| U4 | Schematic compiler + World | `core/src/engine/compile.cpp`, `core/include/factory/model/scenario.hpp`, `core/include/factory/model/time.hpp` | U3 |
| U5 | Kernel blocks (source/processor/buffer/sink) | `core/src/engine/blocks.*` (new), `core/src/kernel/*` (read-mostly) | U4 |
| U6 | Simulation API + day driver + KPIs | `core/src/api/simulator.cpp`, `core/include/factory/api/simulator.hpp` | U3, U4, U5 |
| U7 | Serialization + CLI run mode + day_snapshot | `core/src/api/serialize.cpp`, `core/include/factory/model/log.hpp`, `core/cli/main.cpp`, `core/cli/arguments.*` | U6 |
| U8 | Go API + OpenAPI lockstep | `backend/main.go`, `backend/openapi.yaml` | U1, U7 |
| U9 | Frontend day view (derivations, grid, inspector, stacks) | `frontend/packages/sim-view/src/run-events.ts`, `daily-state.ts` (new), `frontend/packages/simulation-ui/src/simulation/*` | U8 |
| U10 | Schedule editing (horizon, seed, orders, calendars) | `frontend/packages/sim-view/src/{simulation-model,schematic,editor-storage}.ts`, `simulation-ui` inspectors/palette | U4, U9 |
| U11 | Performance, determinism, gates, docs | `core/tests/*`, `backend/*_test.go`, `frontend/apps/web/e2e/*`, `Makefile`, `README.md`, `AGENTS.md` | U1-U10 |

### U1. Event provenance and visible failures

- **Goal:** No synthetic event ever plays back unlabeled, and no verification failure disappears silently.
- **Requirements:** R15, R16 (UI half), AE4, AE5.
- **Dependencies:** none.
- **Files:** `backend/main.go` (run response + demo labeling), `backend/openapi.yaml` (`RunResult.source`, honest descriptions), `frontend/packages/sim-view/src/run-events.ts` (accept additive `source`), `frontend/packages/simulation-ui/src/simulation/factory-simulation-editor.tsx` (demo badge; render verify-failure feedback in Edit mode instead of bouncing silently), `frontend/packages/simulation-ui/src/simulation/simulation-run-bar.tsx` (provenance label).
- **Approach:** Add optional `source` to `RunResult` in all validators in lockstep; Go sets `demo` exactly when `generateDemoEvents` fires, `simulator` otherwise. Fix the Run-mode verify path so diagnostics render in whichever mode the user lands in. Document `/healthz` as liveness-only in OpenAPI/README.
- **Execution note:** Characterization first — pin current demo-event output with a Go test before changing the response shape.
- **Test scenarios:**
  - POST `/runs` with a fake empty-output CLI returns `source:"demo"`; with a fake event-emitting CLI returns `source:"simulator"`.
  - TypeScript `parseSimulationRunResult` accepts both provenances and rejects unknown sources.
  - Editor: a 422 verify response on entering Run mode shows the diagnostic text without requiring a mode switch.
  - CLI unset: `GET /healthz` returns 204 while `POST /runs` and `POST /verify` return 503 (AE5).
- **Verification:** `go test ./...` and `pnpm test` green; manual `make run` smoke shows the demo badge on the sample.

### U2. CLI contract hardening

- **Goal:** The standalone CLI honors its documented exit-code and stream contract under adversarial input.
- **Requirements:** R16 (CLI half), R19.
- **Dependencies:** U1.
- **Files:** `core/src/api/schematic.cpp` (parser nesting-depth and input-size limits -> exit 2), `core/src/api/serialize.cpp` (define `parse_factory` as declared or remove the declaration; honest `has_errors`), `core/src/api/simulator.cpp` (no behavior change yet beyond `has_errors`), `core/cli/main.cpp` (run mode verifies first, exit 1 with diagnostics on stderr), `backend/main.go` (map run-mode exit 1 to 422).
- **Approach:** Depth cap (e.g. 256) and stdin size cap in the parser/CLI; keep error paths on stderr with exit 2. Define `factory::parse_factory` as declared (rename the `parse_factory_def` body, returning an honest unimplemented diagnostic) so the promised API links. Run-mode verify reuses `verify_schematic` so Go and CLI agree.
- **Test scenarios:**
  - 30,000-deep nested JSON via `--layout-stdin` exits 2 (was segfault 139).
  - Blocked-flow schematic in run mode exits 1 with diagnostics on stderr, nothing on stdout.
  - `--help --verify` is rejected or documented as help-only (pin whichever is chosen).
  - External test TU calling `factory::parse_factory` links successfully.
- **Verification:** `ctest --test-dir core/build --output-on-failure` green, including new CLI-level cases in `core/tests/schematic_test.cpp` or a new CLI test target.

### U3. Seeded RNG streams and the recorder

- **Goal:** Provide the two engine services every block needs: reproducible randomness and online event/KPI recording.
- **Requirements:** R2, R14 (recording half).
- **Dependencies:** none (parallel with U1/U2).
- **Files:** Create `core/src/engine/rng.hpp`, `core/src/engine/rng.cpp`, `core/src/engine/recorder.hpp`, `core/src/engine/recorder.cpp`; modify `core/src/CMakeLists.txt` and add `core/src/engine/CMakeLists.txt` (the layer is in no build target today); test `core/tests/engine_test.cpp` (new target).
- **Approach:** `Rng` exposes per-stream `next_u64()` seeded by splitmix64 hash of `(seed, block_index, kind)`; distribution sampling layers on top with the pinned day-conversion rule (KTD5). `Recorder` implements `event_sink`: assigns `seq`, forwards to an optional downstream sink, updates KPI/stock accumulators online, and drops records when `keep_log=false`.
- **Test scenarios:**
  - Two streams seeded identically produce identical 10,000-draw sequences; different block indices produce independent sequences.
  - Recorder assigns strictly increasing `seq` and forwards every record to the sink in order.
  - With `keep_log=false`, recorder retains accumulators but no record storage.
- **Verification:** `ctest` engine tests green; no `std::hash`, wall-clock, or unordered iteration in the new code (review checklist).

### U4. Schematic compiler and shared World

- **Goal:** Turn a parsed schematic plus scenario options into a `factory_def`, a `scenario`, and the runtime World the blocks mutate.
- **Requirements:** R4-R11, R17.
- **Dependencies:** U3 (RNG stream indexing).
- **Files:** Implement `core/src/engine/compile.cpp` (+ header), extend `core/include/factory/model/time.hpp` (`day` unit), extend `core/include/factory/model/scenario.hpp` only if needed for calendar/order carriers (prefer existing `factory_def.calendar` and `scenario.orders`); test `core/tests/compile_test.cpp`.
- **Approach:** Stage 1 mapping per KTD2/KTD6, including the sole definition of the shared runtime World (per-block state, pending queues, capacity gates, interned indices): items interned first-seen; buffer parts -> `buffer_def` + `initial_state`; processor parts -> routings/steps with `constant{processing_ticks}` and basis-point yield; connections -> transports with `constant{delay_ticks}`; source/sink parts -> World specs; capacities -> World per-day gates. Disabled blocks compile to nothing. Calendar windows defined as `[start,end)` offsets within `period`; down/off overrides working.
- **Test scenarios:**
  - `valid-full.json` compiles to 2 item definitions (ore, plate), 1 processor step (3 days), 2 transports (2 and 3 days), initial plate stock 2.
  - A disabled block produces no resource, buffer, or transport.
  - Legacy schematic without `parts`/`delayTicks` compiles with empty parts and 1-day delays.
  - Processor `inputItem == outputItem` is rejected before compilation (parser already enforces; pin it).
- **Verification:** `ctest` compile tests green; `verify_schematic` verdicts unchanged on shared fixtures.

### U5. Kernel blocks: source, processor, buffer, sink

- **Goal:** Concrete `sim::kernel::block` subclasses implementing R5-R9 and R11 against the compiled World.
- **Requirements:** R3-R9, R11.
- **Dependencies:** U4.
- **Files:** Create `core/src/engine/blocks.hpp`, `core/src/engine/blocks.cpp` (one adapter per enabled block holding its parts' state; the shared World definition is created solely in U4); test `core/tests/blocks_test.cpp`.
- **Approach:** Per KTD3: daily phase handling in priority order; arrivals routed by interned item index to buffer/processor/sink; completions on a cancellable channel; every buffer level change emitted to the recorder as `stock_changed` with absolute level; overflow emits `stock_out`. Blocks receive `Recorder*`/`Rng*` by constructor injection (kernel `services` offers neither).
- **Test scenarios:**
  - Source emits `quantityPerCycle` every `intervalTicks` days to its buffer until capacity, then emits `stock_out`.
  - Processor started day *d* completes day *d+processingTicks*; with `scrapPercent: 50` over 1,000 jobs, good count is deterministic and within tolerance of 500 (exact count pinned by seed).
  - Off-shift processor neither starts nor completes; a mid-process shift-off cancels and resumes the remainder on the next working day.
  - Sink consumes at most `quantityPerCycle` per day and completes the order exactly when the remaining quantity reaches zero.
- **Verification:** `ctest` block tests green, including a single-block source->buffer->sink loop with hand-computed daily levels.

### U6. Simulation API, day driver, and KPIs

- **Goal:** Implement `factory::simulation` and the free functions so `run()` executes the closed deterministic loop and `run_report` carries log, daily snapshots, and KPIs.
- **Requirements:** R1-R3, R12-R14.
- **Dependencies:** U3, U4, U5.
- **Files:** `core/src/api/simulator.cpp` (replace all stubs), `core/include/factory/api/simulator.hpp` (add the required bundle constructor taking the U4 compiled bundle; `run(factory_def, scenario)` remains for routings/orders/init-state only), `core/src/api/CMakeLists.txt` (link engine), test `core/tests/simulator_test.cpp`.
- **Approach:** `impl` owns kernel, World, recorder, RNG streams. `run()` = compile, then for each day: apply scheduled commands, `kernel.run_until(day)`, `snap()`; `snapshot_interval=1` day is the CLI default. `validate()` checks compiled-model invariants (unreachable sinks, zero capacities on enabled resources) and `has_errors` honors severity. `compute_kpis` joins recorder accumulators over `[warmup, horizon]` (throughput, mean/p95 cycle time derived from the recorder's per-day-duration histogram, utilization from busy days, buffer mean/max); the standalone `compute_kpis(log)` form builds the identical histogram from the retained log only when `keep_log=true`. `inject()` schedules a command event at the current day. `run_replications` stays sequential with per-replication seeds unless a later unit parallelizes by index.
- **Test scenarios:**
  - Sample line over 30 days: snapshot count == 30, buffer levels match a hand-computed table (AE2).
  - Same schematic+seed twice -> identical log size, identical final snapshot (AE1 at library level).
  - Warmup exclusion: KPIs with warmup=10 equal KPIs computed over days 10..horizon only.
  - `validate()` flags an unreachable sink and an enabled zero-capacity resource; `has_errors` true only for error severity.
- **Verification:** `ctest` simulator tests green; no unordered-container iteration in impl (review checklist); `simulation::step/run_until/snap` exercised by tests, not just `run()`.

### U7. Serialization, `day_snapshot`, and CLI run mode

- **Goal:** The CLI emits the real stream: intra-day events plus one `day_snapshot` per day, with provenance-ready metadata.
- **Requirements:** R2, R12, R15 (CLI half), R17.
- **Dependencies:** U6.
- **Files:** `core/include/factory/model/log.hpp` (add `day_snapshot` payload struct + variant entry), `core/src/api/serialize.cpp` (`append_event_payload` branch — the `static_assert` fallback forces it; implement `to_json(snapshot)`; `hash_of` via FNV-1a canonical form; remove or implement remaining stub declarations honestly (`parse_factory` is owned by U2)), `core/cli/main.cpp` + `core/cli/arguments.*` (stdin envelope `{schematic, scenario?}` or bare schematic; run mode streams NDJSON to stdout, summary to stderr), tests in `core/tests/schematic_test.cpp` and new `core/tests/cli_test.cpp` driving the built binary.
- **Approach:** Recorder-fed `to_ndjson` streaming (no full-report retention in CLI mode). Snapshot payload mirrors `snapshot.hpp` with composite arrays; `optional current_job` serializes as omitted-vs-null decided once and documented for Go/TS validators.
- **Test scenarios:**
  - Sample run stdout parses as NDJSON lines; exactly one `day_snapshot` per horizon day, `seq` strictly increasing, `time` non-decreasing.
  - `run_metadata` hashes stable across runs and change when the schematic changes.
  - Bare-schematic stdin (legacy) and envelope stdin produce identical streams for the same horizon/seed.
- **Verification:** Live CLI smoke on `valid-full.json` (365-day default and `--verify` short horizon); `ctest` green.

### U8. Go API and OpenAPI lockstep

- **Goal:** Go validates the new contract surface (scenario, composite `day_snapshot`), enforces size budgets, and returns simulator events with provenance.
- **Requirements:** R10, R15-R19, AE4.
- **Dependencies:** U1, U7.
- **Files:** `backend/main.go` (scenario request fields + exact-key validation, composite payload kind in `validateEventPayload`, `source` field, pre-flight size estimate, run exit-1 -> 422), `backend/openapi.yaml` (scenario schema, `day_snapshot` payload schema, `source`, documented 403/404/405 and `/healthz`), `backend/main_test.go`, `backend/contract_fixtures_test.go` (new scenario/day fixtures).
- **Approach:** Additive-only wire changes; old consumers reject unknown event types by design, so all four implementations land together (R17). Demo fallback remains only behind the empty-stream condition and is labeled (KTD8). The output budget uses the KTD10 estimate including quantity-driven terms, `maxOutputBytes` rises to 16 MiB, and capped-buffer exceedance maps to 413.
- **Test scenarios:**
  - POST `/runs` with scenario `{horizonDays: 30, seed: 7}` reaches the fake CLI as the envelope; response `source:"simulator"`.
  - Over-budget horizon (by the estimate formula) returns 413 before CLI execution.
  - A short-horizon, few-entity schematic with huge `quantityPerCycle`/capacity values is rejected 413 pre-flight (quantity-driven output, not horizon alone).
  - A `day_snapshot` payload with a wrong nested key, missing optional field, or unknown resource status is rejected 500 by the stream validator (fake CLI), never passed through.
  - CLI exit 1 on `/runs` maps to openapi-documented 422 with diagnostics.
- **Verification:** `go test ./...` green; OpenAPI examples added for runs/verify success and error shapes.

### U9. Frontend day view

- **Goal:** Users scrub by day and see one consistent daily state across grid, inspector, and stacks chart, backed by pure sim-view derivations.
- **Requirements:** R12-R13, F2, AE2, AE3.
- **Dependencies:** U8.
- **Files:** `frontend/packages/sim-view/src/run-events.ts` (`day_snapshot` union + composite validation kind), new `frontend/packages/sim-view/src/daily-state.ts` (`getSnapshotAtDay`, `getStacksOverTime`, day indexing built once), `frontend/packages/sim-view/src/index.ts`, `frontend/packages/simulation-ui/src/simulation/simulation-run-bar.tsx` (step=1 day slider, prev/next-day, provenance label), `simulation-grid.tsx` (day-indexed derivation replacing replay-from-scratch; multi-job WIP markers; buffer level display), `block-inspector.tsx` (daily state section), new `stacks-chart.tsx` (dialog from run bar, cursor synced to playback), `event-format.ts` (new case); tests in `sim-view/test/*` and `simulation-ui/test/*`.
- **Approach:** Playback rate becomes days/sec (1x = 1 day/s; speeds stay 0.25-4x); `currentTime` snaps to whole days for state derivation. Grid derivation becomes snapshot lookup, eliminating the single-workpiece limitation and per-render replay. Events dialog groups by day.
- **Test scenarios:**
  - `getStacksOverTime` over a fixture stream returns absolute levels per (buffer,item) per day and ignores intra-day `stock_changed` deltas (no double-count).
  - Seeking backward after playing forward yields the identical day state as seeking directly (snapshot purity).
  - Two concurrent jobs render at their own blocks on the same day (regression for single-workpiece overwrite).
  - A `day_snapshot` with an unknown payload field fails `parseSimulationRunResult`.
  - TypeScript golden fixture: the seed-1 sample stream parses with the expected `day_snapshot` count/days and `source:"simulator"` (AE1 TypeScript leg).
- **Verification:** `pnpm test` and `pnpm typecheck` green; manual scrub of a 365-day sample stays responsive (no per-frame full replay).

### U10. Schedule editing in the editor

- **Goal:** Designers can set horizon, seed, warmup, per-day orders, and per-block working calendars, and those persist and round-trip through the schematic contract.
- **Requirements:** R10-R11, F1.
- **Dependencies:** U4 (contract shapes), U9 (playback surfaces them).
- **Files:** `frontend/packages/sim-view/src/simulation-model.ts` (schedule types + validation alongside `isFactoryPartValid`), `frontend/packages/sim-view/src/schematic.ts` (emit scenario), `frontend/packages/sim-view/src/editor-storage.ts` (persist + import schedule, back-compatible with saved v1 designs), `frontend/packages/simulation-ui/src/simulation/factory-simulation-editor.tsx` (run settings + orders/calendar editing surfaces), `block-inspector.tsx` / `part-editor.tsx` (per-block calendar fields, day-denominated labels).
- **Approach:** Scenario edits live with the design (localStorage) and travel in the run request; `capacityPerMinute` UI labeled as units/day per KTD6 with the field name unchanged on the wire.
- **Test scenarios:**
  - Round-trip: design with orders and a Mon-Fri calendar -> schematic -> import -> identical schedule.
  - Legacy saved design (no schedule) loads with defaults (365/1/always-on).
  - Integrity: block editing rejects negative horizon, zero/negative quantities, duplicate order ids, and out-of-horizon release days with inline messages.
  - Toggling a block's working days changes its `resource_shift` days in a live run fixture.
- **Verification:** `pnpm test` green; saved-design reload preserves schedule (manual + storage tests).

### U11. Performance budgets, determinism gates, docs, and CI-equivalent checks

- **Goal:** Prove determinism and performance continuously, and make the repo's gates match its claims.
- **Requirements:** R2, R18-R19, Success Criteria.
- **Dependencies:** U1-U10.
- **Files:** `core/tests/determinism_test.cpp` (new), a small benchmark driver under `core/tests/` or `core/cli/` (365-day sample, prints time/events/bytes), `frontend/apps/web/e2e/smoke.spec.ts` (day-view assertions that playback actually advances), `Makefile` (`typecheck` added to `test`), `README.md`, `AGENTS.md`, `backend/openapi.yaml` (final alignment pass).
- **Approach:** Golden NDJSON hash for the sample fixture (seed 1, 365 days) asserted in C++ tests; Go test asserts the same stream validates and survives the size budget; benchmark numbers recorded in the plan's verification notes and the perf budget pinned from measurement (not estimated). Playwright gains a real advancement assertion (event count/day changes between t and t+2s).
- **Test scenarios:**
  - Golden hash matches on this machine and in `go test` fixture validation.
  - Benchmark: 365-day sample completes within the pinned budget; over-budget synthetic horizon is rejected pre-flight.
  - E2E: sample run -> seek day 10 -> stacks chart shows day-10 cursor -> inspector shows day-10 buffer level.
- **Verification:** `make test` (now incl. typecheck) green end-to-end — noting the local `mise` pnpm shim workaround — plus recorded benchmark output.

---

## Verification Contract

| Check | Command | Proves |
|---|---|---|
| C++ unit + CLI tests | `cmake -S core -B core/build && cmake --build core/build && ctest --test-dir core/build --output-on-failure` | Parser, compiler, blocks, simulator, determinism golden stream |
| Single C++ suite | `ctest --test-dir core/build -R factory_schematic_test` | Schematic contract regression |
| Go tests | `cd backend && go test ./...` | Validators, handlers, provenance, size budgets, fixtures |
| Frontend tests | `cd frontend && pnpm test` | sim-view derivations/playback, simulation-ui formatting |
| Typecheck (becomes part of `make test` in U11) | `cd frontend && pnpm typecheck` | Cross-package type contract incl. `day_snapshot` |
| Live smoke | `make run`, then Load sample -> Run -> Play | End-to-end compiled simulation, day scrubbing, stacks |
| Benchmark | built benchmark driver (U11) | 365-day time/memory/output budgets |

Environment note from the audit: the `mise` pnpm shim is unset on this machine, so `make test` currently fails at `setup` while direct pnpm-binary invocation passes (34 sim-view + 6 simulation-ui tests) and `pnpm typecheck` is clean. U11 fixes the gate; until then, record which invocation was used.

## Definition of Done

- All units U1-U11 landed; `make test` (including typecheck) green under one documented invocation.
- AE1-AE5 each have an automated test named in their owning unit.
- The sample demo path (`make run`) plays simulator events labeled `source:"simulator"`; removing the CLI path degrades to a labeled demo fallback or an honest error, never silent fabrication.
- No stub remains reachable from the CLI run path: `parse_factory` links, `has_errors` is honest, `simulation` executes, and `core/src/engine/` is compiled and tested.
- Docs (`README.md`, `AGENTS.md`, `backend/openapi.yaml`) describe day semantics, scenario fields, provenance, and budgets exactly as implemented; abandoned-attempt code from the work is removed, not left in the diff.

## Open Questions

None blocking. Recorded assumptions needing the author's confirmation at review, with defaults already chosen so work can proceed:

- Default horizon 365 days (KTD9) — confirm or change; cost is small either way.
- `capacityPerMinute` as units/day gate (KTD6) — confirm against intended part semantics; the alternative (ignore in simulation, verify-only) is a one-line compiler change.
- Wire rename to `*Days` deferred to a future schemaVersion 2.0 — confirm v1.0 name freeze is acceptable for the defense narrative.
