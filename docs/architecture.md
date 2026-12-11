# factory_core Architecture and Simulation Kernel

This document explains how `factory_core` works under the hood: how a drawing made of blocks becomes a deterministic, day-by-day factory simulation, and how the resulting events and daily snapshots travel back to the browser. It is written for a reader who wants to understand (or defend) the system: the C++ simulation core first, the Go API second, and the frontend only where it completes the end-to-end flow.

Everything described here is implemented behavior, verified against the code and `backend/openapi.yaml`. The design intent behind it is recorded in `docs/plans/2026-12-11-0337-feat-deterministic-day-simulation-plan.md`.

## 1. The system in one picture

`factory_core` has three runtime parts and one design-time contract:

| Part | Technology | Role |
|---|---|---|
| Simulation core | C++23 (`core/`) | Parses and verifies schematics, compiles them into a factory model, runs the deterministic day-by-day simulation, streams events |
| API service | Go 1.22, stdlib `net/http` only (`backend/`) | Validates requests strictly, enforces size/time budgets, launches the C++ CLI without a shell, validates its NDJSON stream, returns it as JSON |
| Frontend | TypeScript/React pnpm workspace (`frontend/`) | Block editor, schematic serialization, playback engine, day-by-day inspection views |
| Contract | JSON schema (duplicated in four implementations) | The schematic/scenario/event shapes every part agrees on |

```mermaid
flowchart TB
  ED["Editor<br/>blocks, parts, wires, schedule"] --> SV["sim-view<br/>schematic + scenario"]
  SV -->|POST /api/v1/runs| GO["Go API<br/>simdomain validation · simrunner execution"]
  GO -->|stdin envelope, no shell| CLI["factory_cli<br/>parse · verify · compile · simulate"]
  CLI -->|NDJSON on stdout| GO
  GO -->|"{source, events[]} JSON"| SV
  SV --> UI["simulation-ui<br/>grid by day · inspector · stacks chart"]
```

Two facts shape everything else:

1. **Time is measured in days.** One simulation tick is one day. Durations in the schematic (`intervalTicks`, `processingTicks`, `delayTicks`) are day counts, whatever their legacy field names say. A 365-day run of the sample factory is 365 ticks.
2. **The simulation is deterministic.** The same schematic, scenario, and seed produce a byte-identical event stream on every run, on every machine. There is no wall clock, no thread scheduling, and no hash-order iteration anywhere in the simulation path.

## 2. Repository map

| Path | What lives there |
|---|---|
| `core/include/factory/model/` | Plain data types: `schematic`, `factory_def`, `scenario`, `snapshot`, `log`, `kpi`, `report`, `time`, `distribution`, `orders`, `commands`, `policy` |
| `core/include/factory/api/` | Public C++ API: `simulator.hpp` (run/simulation), `serialize.hpp` (NDJSON/JSON), `verify.hpp` (material-flow check) |
| `core/src/api/` | Schematic JSON parser, verifier, NDJSON serializer, and the `factory::simulation` implementation |
| `core/src/kernel/` | Generic discrete-event kernel (`sim::kernel`) — no factory knowledge |
| `core/src/engine/` | Factory layer on top of the kernel: `compile` (schematic → model), `blocks` (block adapters + runtime World), `rng` (seeded streams), `recorder` (event sink + accumulators) |
| `core/cli/` | `factory_cli` — argument parsing and the stdin/stdout program used by the Go service |
| `core/tests/` | C++ test suites: schematic, engine, compile, blocks, simulator (incl. determinism golden + bench) |
| `backend/main.go` | Thin HTTP server: env config, CORS, handlers |
| `backend/internal/simdomain/` | Go domain logic: schematic/scenario validation, event-payload validation, demo-event fallback (isolated, labeled) |
| `backend/internal/simrunner/` | Go infra: CLI execution with capped buffers/timeout, NDJSON stream parsing, pre-flight size estimate |
| `frontend/packages/sim-view/` | Platform-neutral TypeScript: model, schematic serialization, event validation, playback state machine, daily-state derivations |
| `frontend/packages/simulation-ui/` | React components: editor, grid, run bar, inspectors, stacks chart |
| `frontend/apps/web/` | Thin Next.js demo shell wiring the packages to the Go API |
| `testdata/schematics/` | Shared contract fixtures (3 valid, 6 invalid) asserted by C++, Go, and TS test suites |

## 3. End-to-end execution flow

```mermaid
sequenceDiagram
  participant U as User
  participant E as Editor (TS)
  participant G as Go API
  participant C as factory_cli (C++)
  participant K as sim::kernel + blocks
  U->>E: design blocks, parts, wires, schedule
  U->>E: switch to Run
  E->>G: POST /verify {schematic}
  G->>C: --verify --layout-stdin
  C-->>G: exit 0, or exit 1 + diagnostics (422)
  E->>G: POST /runs {schematic, scenario?}
  G->>G: validate + size pre-flight estimate
  G->>C: --layout-stdin (envelope or bare schematic)
  loop each simulated day
    C->>K: run_until(day) — commands, completions, arrivals, pulls
    K-->>C: events via recorder
    C-->>G: NDJSON lines (events + one day_snapshot per day)
  end
  C-->>G: exit 0
  G->>G: validate stream (envelope, seq, payloads, budget)
  G-->>E: {status, source:"simulator", events}
  E->>E: parse → playback state → day-indexed views
```

The important properties of this flow:

- **The CLI is the only simulator.** Go never interprets simulation semantics; it validates, budgets, transports, and re-validates the stream. The frontend never computes simulation outcomes; it validates and derives views.
- **Verification happens twice, at different layers.** The editor verifies before running (so material-flow errors surface before any simulation starts), and CLI run mode verifies again internally (exit 1 → HTTP 422), so direct API callers cannot bypass it.
- **Events and snapshots share one stream.** Intra-day events (`step_started`, `stock_changed`, …) and the per-day `day_snapshot` records are interleaved in a single NDJSON stream with one strictly increasing `seq` space, so playback ordering needs no merge logic.

## 4. The schematic contract

A schematic is the design-time document. Its shape is fixed at `schemaVersion: "1.0"`:

```json
{
  "schemaVersion": "1.0",
  "grid": {"columns": 128, "rows": 128, "coordinateSystem": "zero-based"},
  "blocks": [
    {"id": "source", "name": "Source", "position": {"column": 1, "row": 1},
     "config": {"capacityPerMinute": 60, "enabled": true,
       "parts": [{"type": "source", "item": "ore", "quantityPerCycle": 2, "intervalTicks": 4}]}},
    {"id": "assembler", "name": "Assembler", "position": {"column": 2, "row": 1},
     "config": {"capacityPerMinute": 45, "enabled": true,
       "parts": [
         {"type": "processor", "inputItem": "ore", "outputItem": "plate", "processingTicks": 3, "scrapPercent": 1},
         {"type": "buffer", "item": "plate", "capacity": 10, "initialStock": 2}]}},
    {"id": "destination", "name": "Destination", "position": {"column": 3, "row": 1},
     "config": {"capacityPerMinute": 90, "enabled": true,
       "parts": [{"type": "sink", "item": "plate", "quantityPerCycle": 1}]}}
  ],
  "connections": [
    {"id": "ore-line", "from": "source", "to": "assembler", "delayTicks": 2},
    {"id": "plate-line", "from": "assembler", "to": "destination", "delayTicks": 3}
  ]
}
```

Semantics that matter for the simulation:

- **Blocks** are the central unit. Each block sits on one grid cell (128×128, zero-based), has a name, an enabled flag, and a list of **parts** that customize it. At most one part of each type per block.
- **Parts** are the factory pieces:
  - `source{item, quantityPerCycle, intervalTicks}` — emits `quantityPerCycle` units of `item` every `intervalTicks` days.
  - `processor{inputItem, outputItem, processingTicks, scrapPercent}` — consumes 1 unit of `inputItem`, works `processingTicks` days, produces 1 unit of `outputItem` with a deterministic scrap draw.
  - `buffer{item, capacity, initialStock}` — holds stock of one item, starting at `initialStock`.
  - `sink{item, quantityPerCycle}` — consumes up to `quantityPerCycle` units/day of `item`; consumes against open orders first (below).
- **Connections** are directed material relationships: items flow `from` → `to` with a transit delay of `delayTicks` days (default 1 when omitted). One connection per unordered block pair.
- `capacityPerMinute` is a legacy wire name. In the day-based simulation it is reinterpreted as a **per-day throughput gate** (max units/day the block may emit, start, or consume); it is not multiplied by 1440.

### Validation: one contract, four implementations

The same contract is enforced independently in C++ (`core/src/api/schematic.cpp`), Go (`backend/internal/simdomain`), TypeScript (`frontend/packages/sim-view`), and published as `backend/openapi.yaml`. All four reject unknown fields (exact key sets), duplicate ids/cells/connection pairs, self-connections, unknown endpoints, out-of-range positions, non-positive durations, `initialStock > capacity`, and processor `inputItem == outputItem`. The shared fixtures in `testdata/schematics/` pin the verdicts across implementations; a drift in any copy fails a test suite. On top of shape validation, `verify_schematic` (`core/src/api/verify.cpp`) checks material flow qualitatively: every enabled source must reach an enabled sink through directed, item-compatible routes (processors transform items inside their block), every enabled processor's input and output must participate, every enabled block needs positive capacity. It deliberately does not check rates or quantities — a verified design can still starve, and that is exactly what the simulation is for.

## 5. The scenario contract (run-time schedule)

A run may carry a `scenario` next to the schematic. It is what makes the simulation a *schedule-driven* system rather than a fixed reaction to the drawing:

```json
{"schematic": { "...": "..." },
 "scenario": {
   "horizonDays": 365, "warmupDays": 0, "seed": 1,
   "orders": [{"id": "order-001", "item": "plate", "quantity": 40, "releaseDay": 10, "dueDay": 60, "priority": 1}],
   "calendars": [{"blockId": "assembler", "periodDays": 7, "windows": [{"startDay": 0, "endDay": 5}]}]
 }}
```

| Field | Meaning | Default |
|---|---|---|
| `horizonDays` | Days to simulate (≥ 1) | 365 |
| `warmupDays` | Leading days excluded from KPIs (`0 <= warmup < horizon`) | 0 |
| `seed` | Determinism seed (safe integer ≥ 0) | 1 |
| `orders[]` | Real orders released on `releaseDay`, due on `dueDay`, fulfilled FIFO by sinks | none |
| `calendars[]` | Per-block working windows: `[startDay, endDay)` offsets within `periodDays`; a down/off window overrides a working one | always on |

Sources additionally create **push jobs** that need no orders: their snapshot jobs carry `order: "push-<item>"`. Sink consumption fulfils real orders first (FIFO by `(releaseDay, id)` per item) and emits `order_completed` when an order's remainder hits zero, `late` exactly when completion day exceeds `dueDay`.

Bounds are enforced identically by the Go validator and the CLI parser; violations are HTTP 400 / CLI exit 2 before any simulation starts.

## 6. Stage 1 — Compiling the schematic

`factory::engine::compile_schematic` (`core/src/engine/compile.cpp`) translates the design into the two runtime models the rest of the system speaks:

```mermaid
flowchart LR
  S["schematic<br/>blocks · parts · connections"] --> C["compile_schematic"]
  C --> FD["factory_def<br/>items · buffers · resources<br/>routings/steps · transports"]
  C --> SC["scenario<br/>seed · horizon · warmup<br/>init stock · orders"]
  C --> WS["world_spec<br/>source/sink specs · capacity gates<br/>pending queues · interned indices"]
```

Mapping rules (all deterministic, in schematic input order):

- Distinct item names → `item_def`s, interned first-seen. An item only ever sourced is a raw material; only ever sunk is a finished good.
- `buffer` part → `buffer_def "<block>/buffer"` (`restricted_to` its item) plus an `init_state` entry with `initialStock`.
- `processor` part → one routing/step: `process_time = constant{processingTicks}` days, consumes/produces 1 unit, `yield = 1 − scrapPercent/100` (carried internally as integer basis points). Input/output buffers reuse the block's buffer part when its item matches, else synthesized unbounded `<block>/in` / `<block>/out` buffers.
- `connection` → `transport_def` from the producer's out/buffer to the consumer's in/buffer **for the carried item**, travel time `constant{delayTicks}` days — destination acceptance is preferred, mirroring the verifier's routing.
- Source/sink parts and the per-day capacity gate have no `factory_def` home; they live in the `world_spec`. Disabled blocks compile to nothing at all.

The compile result is a bundle: `{factory_def, scenario, world_spec}` (`engine::compiled_schematic`). The public simulation API has two entry points over it: the bundle constructor (full fidelity, used by the CLI) and the plain `(factory_def, scenario)` constructor (routings/orders/init-state only — schematic-only fields cannot be reconstructed from a `factory_def` alone).

## 7. Stage 2 — The kernel

`sim::kernel` (`core/src/kernel/`) is a small generic discrete-event kernel with no factory knowledge. Its design choices are what make the simulation deterministic and fast:

- **Events are values.** Each queued event is a ≤48-byte trivially-copyable struct `{time, seq, payload{a,b}, target, generation, kind, priority, channel}`. No heap allocation per event; the queue is a single 4-ary heap over a `vector` (`event_queue.hpp`), pre-reservable via `queue_reserve`.
- **Total deterministic order.** Events fire ordered by `(time, priority, seq)`. `seq` is assigned monotonically at schedule time, so simultaneous events have a fixed, reproducible order — simultaneously-scheduled events can never tie. Heap shape cannot affect output.
- **Priorities are phases.** `system(0) < handshake(1) < fault(2) < completion(3) < arrival(4) < normal(5)`. The day driver uses this as intra-day phase ordering: commands/shifts first, then faults, completions, arrivals/emissions, then pulls and consumption.
- **Cancellation is generational.** A block can cancel its own future events on a channel; stale events are discarded lazily at dispatch (and counted). This is how a processor job interrupted by shift-off is cancelled and resumed without losing track of it.
- **Guard rails.** Scheduling validates target, delay ≥ 0, and `now + delay` overflow; a per-tick storm cap (default 1,000,000 events at one instant) halts pathological zero-delay loops as `tick_storm` instead of spinning forever. Handler exceptions become `model_error` halts with a recent-events ring for diagnosis.
- **Time only moves forward across events.** `run_until(t)` dispatches everything ≤ `t` and advances the clock to `t` even on idle days — the property the day driver relies on (below). `sim_time` is a plain `int64` alias of the model's day tick.

Blocks implement three methods — `init`, `handle`, `finish` — and interact with the world only through `context`: `schedule(target, delay, kind, payload)`, `schedule_self(...)`, `cancel(channel)`, `now()`. There is deliberately **no** logging, RNG, or snapshot service on that interface; adapters receive a `Recorder*` and a per-block RNG stream by constructor injection.

## 8. Block adapters and material flow

One adapter (`engine::block_adapter`, `core/src/engine/blocks.cpp`) runs per enabled schematic block, holding that block's parts' runtime state inside a shared mutable `runtime_world`. Internally it mirrors the verifier's intra-block flow: anything a block produces is offered, in pinned order, to (1) its own processor, (2) its own buffer, (3) its own sink quota, (4) its per-item pending queue — then to outgoing transports.

```mermaid
flowchart TB
  DAY["DAY tick (system phase)"] --> TR["Transports pull<br/>start-of-day units, up to daily gate"]
  TR --> EM["Source emits<br/>on cadence, up to gate"]
  EM --> AL["Allocate: processor → buffer → sink → pending"]
  CO["Processor completes<br/>(cancellable channel)"] --> AL
  AR["Transport arrives<br/>(arrival phase)"] --> AL
  AL --> ST["stock_changed (absolute level)<br/>step/job/order records → Recorder"]
```

Rules that pin the semantics (these are what the hand-computed test tables and the golden stream encode):

- **Transports pull only units present at the start of the day**, up to the producing block's remaining daily capacity gate, buffer first then pending queue. A unit produced today does not travel today. Arrivals land `delayTicks` days later.
- **Pending queues never drop.** Overflow past buffer capacity waits in the pending queue; `stock_out` is emitted only for unmet processor/sink *demand*.
- **Processor:** 1 unit per run. Start requires an idle, on-shift resource; completion is a cancellable timer. Shift-off or breakdown mid-process cancels the timer and resumes the remainder on the next working day. Scrap is one Bernoulli draw per unit from the block's RNG stream (basis-point integer math, platform-stable).
- **Sink:** at most `quantityPerCycle` units/day, fulfilled against open orders FIFO; `order_completed` at zero remaining.
- **Calendars:** evaluated at each day tick; transitions emit `resource_shift` and appear in snapshots as `off_shift`. Off-shift blocks retain pending work and do not start or process.

Payloads between blocks are just `{item_index, quantity}` in the kernel's two-word event payload — string ids exist only at compile and record boundaries.

## 9. The day driver and `factory::simulation`

`factory::simulation` (`core/src/api/simulator.cpp`) owns the kernel, the runtime World, the recorder, and the RNG streams. Its driver loop is intentionally boring:

```text
for day = 1 .. horizon:
    apply scheduled + queued commands due today      (system phase)
    release scenario orders with releaseDay == day   (order_released)
    kernel.run_until(day)                            (all phases fire in priority order)
    if snapshot due: snapshots.push(snap())          (buffers, resources, jobs)
```

API semantics worth knowing:

- `run_until(t)` advances day-by-day with snapshots; `step()` is a deliberate escape hatch — exactly one kernel dispatch, no commands, no snapshots, and days crossed only via `step()` are not revisited.
- `snapshot_interval`: `1` = daily (what the CLI uses), `N` = every Nth day plus a final snapshot, `0` = finish-only for long-lived `simulation` objects; the free `run()` function coerces `0` to daily.
- `inject(cmd)`: `release_order`/`cancel_order` apply immediately; `set_resource_online`, `force_breakdown`, `change_policy` queue to the next day-start boundary.
- `finish()` drives to the horizon, computes KPIs over `[warmup, horizon]`, and is idempotent. `run_replications` is sequential with `seed = base_seed + i` per replication, collected by index — never by completion order.

### KPIs without retaining the log

The recorder aggregates online: order/job counts, per-(buffer,item) stock series, busy-day totals per resource, down intervals, and a **cycle-time histogram** (one counter per whole-day duration). Mean and p95 cycle time are derived from that histogram at `finish()`, so the streaming path (`keep_log=false`) never stores per-job samples. The standalone `compute_kpis(log, …)` rebuilds the identical accumulators from a retained log. Buffer mean wait is currently reported as 0 (documented approximation).

## 10. Determinism guarantees

Determinism is synthesized, not hoped for:

- **Per-stream RNG.** Each block gets streams seeded by a splitmix64-style hash of `(scenario.seed, block_index, stream_kind)`. A single global RNG would make every draw depend on global dispatch order and counts; per-stream seeding confines that to the block itself. Distribution sampling converts to integer days with one pinned rule, `max(1, ceil(x))`.
- **Integer math where it counts.** Scrap is tested on raw `uint64` draws against basis points; capacities, quantities, and times are integers. Floats appear only in KPI aggregates, accumulated in fixed order.
- **No unordered iteration.** Dispatch, snapshot, and KPI order follow compile (input) order or lexicographic id order. Unordered maps are lookup-only.
- **Canonical hashing.** `hash_of` is FNV-1a over a sorted-id serialization (doubles by bit pattern) — `std::hash` values are implementation-defined and are never used.
- **Pinned by test.** A golden test runs the sample factory for 365 days through the real CLI twice and asserts byte-identical stdout with a pinned FNV-1a hash (`b9cea03ad5ce458b` at time of writing).

## 11. Recorder, serialization, and the wire stream

Blocks emit `log_record`s into the `Recorder` (`factory::event_sink`), which assigns sequence numbers, forwards records to an optional downstream sink, updates accumulators, and retains the log only when `keep_log` is set. `factory::to_ndjson` (`core/src/api/serialize.cpp`) renders records as newline-delimited JSON, one object per line, with the strict envelope `{seq, time, type, payload}` and exact per-type payload keys for all 14 event types (the 13 operational types plus `day_snapshot`). String escaping is hand-rolled and covered by tests.

The CLI adds one twist: its streaming sink **renumbers** records with its own wire sequence counter as it writes each day's events followed by that day's `day_snapshot` (built from `snap()`), guaranteeing strictly increasing `seq` and non-decreasing `time` across the mixed stream even though the recorder stamps its own internal sequence. `keep_log=false` on this path, so the CLI process retains only the bounded snapshot series, not the full log.

`day_snapshot` payload shape (time = day index):

```json
{"buffers":  [{"buffer": "assembler/buffer", "item": "plate", "quantity": 7}],
 "resources":[{"resource": "assembler/resource", "status": "busy", "current_job": "job-0042"}],
 "jobs":     [{"job": "job-0042", "order": "push-ore", "next_step": "assembler/step",
               "location": "assembler/buffer", "quantity": 1}]}
```

- `status` ∈ `idle | busy | down | off_shift`; `current_job` is **always present** — a non-empty string when busy, JSON `null` otherwise.
- `quantity` values are safe integers ≥ 0. `order`/`next_step` accept empty strings (push jobs not yet routed carry `""` for `next_step`).
- Stacks-over-time charts must read these absolute snapshot levels — never sum intra-day `stock_changed` deltas, or the chart double-counts.

### CLI reference

| Invocation | Behavior |
|---|---|
| `--layout-stdin` (bare schematic) | Parse, verify (exit 1 on diagnostics), simulate with defaults (365 days, seed 1), stream NDJSON |
| `--layout-stdin` (envelope) | Same, with the supplied scenario |
| `--layout-json <json>` | Same as stdin, from argv |
| `--verify` (either input) | Schematic-only material-flow check; prints a summary on stdout, diagnostics on stderr |

Exit codes: `0` success, `1` verification diagnostics, `2` malformed input/usage. Input is capped (JSON nesting ≤ 256, input ≤ 16 MiB) with clean exit-2 failures — never a crash. Diagnostics always go to stderr; stdout in run mode is pure NDJSON.

## 12. The Go API

`backend/` is a dependency-free Go service. `main.go` is now only wiring (env config, CORS, handlers); the logic lives in two internal packages:

- **`internal/simdomain`** — schematic/scenario validation (exact keys, bounds, safe integers), event-payload validation including the composite `day_snapshot` shape, and the demo-event generator (isolated, commented demo-only).
- **`internal/simrunner`** — CLI execution (`Runner` with timeout + capped stdout/stderr buffers), NDJSON stream parsing (envelope keys, monotonic `seq`, non-decreasing `time`, per-type payloads), and the pre-flight size estimate.

Routes: `GET /healthz` (liveness only — 204 even if the CLI is unconfigured), `POST /api/v1/runs`, `POST /api/v1/verify`. A run request is `{schematic, scenario?}`; the scenario is validated, size-estimated, and forwarded as an envelope, while `/verify` forwards the schematic only. Errors map as: malformed/validation → 400, oversize (body > 1 MiB, estimate or actual output > 16 MiB) → 413, material-flow failure → 422, CLI/start failure → 500, CLI unconfigured → 503, disallowed `Origin` → 403.

The size budget is a formula, not a guess: `horizonDays × (snapshotUpperBound + perDayEventUpperBound)`, with per-day terms derived from part quantities, intervals, capacities, and connection counts, saturating arithmetic, and the capped buffer as backstop. The sample factory's real 365-day output is ~1.7 MB — comfortably inside the 16 MiB budget, which is the point of the exercise.

When the CLI legitimately emits nothing (empty stream), Go substitutes a deterministic demo cycle and labels it `source: "demo"` (vs `"simulator"` for real CLI output). With a working CLI this path is a safety net, not the product.

CORS is exact-match against `FACTORY_ALLOWED_ORIGIN` (unset rejects any `Origin` header) — browser policy for the local demo, not authentication; non-browser clients without an `Origin` are unaffected.

## 13. Frontend integration (brief)

The frontend consumes the validated stream; client analytics aggregate wire data only and compute no simulation outcomes.

- `@orbit/sim-view` (pure TypeScript): schematic/scenario types and serialization, strict run-response validation (including composite `day_snapshot` and trailing `run_summary` payloads), the day-based playback state machine (1 day/sec at 1×, speeds 0.25–4×, seek clamps to whole days), memoized `daily-state.ts` derivations (`buildDayIndex`, `getSnapshotAtDay`, `getStacksOverTime`), and `analytics.ts` results (orders board, scrap/yield, utilization/downtime, stock-outs, WIP, push production). Backend `run_summary` KPIs are preferred over client derivations where present; demo streams fall back to the derivations.
- `@orbit/simulation-ui` (React): the editor (storage/transport injected via the `storage`/`fetchFn` props, localStorage/global fetch by default) with a dedicated Schedule surface (horizon/warmup/seed, orders, working-day calendars) and an estimate-driven output budget meter; the operating grid (day-snapshot machine states, buffer fills, per-job WIP markers, per-day stock-out/scrap badges); the run bar (day stepping, keyboard play/pause/seek, budget meter) with events, results-board, and small-multiple stacks dialogs; the per-day inspector; and a keyboard-operable, responsive layout. Design tokens ship as the package's `tokens.css` subpath instead of demo-app CSS overrides.
- `apps/web` is a thin Next.js shell that injects endpoints; it contains no simulation logic.

## 14. Performance and memory profile

Measured on the sample factory (3 blocks, 365 days, seed 1) via `factory_bench`:

| Metric | Value |
|---|---|
| Wall time | ~0.01–0.07 s |
| Events processed | 2,160 |
| Snapshots | 365 |
| NDJSON output | 1,682,970 bytes |
| Peak RSS | ~5.2 MB |

Why it stays cheap: events are 48-byte values in a reserved 4-ary heap; the day driver never retains the log on the streaming path; retained state is the snapshot series, bounded by `horizon × entities`; serialization is offline per record, never in the dispatch hot loop. The Go side mirrors the discipline with capped buffers and the pre-flight estimate, so pathological inputs fail before execution rather than mid-stream.

## 15. Library packaging

Each layer is buildable and consumable separately: C++ targets (`factory::kernel`, `factory::engine`, `factory::core`, `factory::model`) install with a CMake package config and can be embedded (tests optional via `FACTORY_BUILD_TESTS`, also accepting Orbit's `SIM_BUILD_TESTS` spelling); the Go logic sits in importable `internal/simdomain` and `internal/simrunner` packages behind a thin `main`; the TypeScript packages are dist-exported workspace packages with the React one taking storage/transport as injectable props. The demo shell (`apps/web`, the Makefile three-process flow) is intentionally not part of the libraries.

## 16. Testing map

| Suite | Command | Covers |
|---|---|---|
| C++ | `ctest --test-dir core/build --output-on-failure` | Parser/verifier, engine RNG/recorder, compiler, blocks, simulator incl. golden determinism |
| Go | `cd backend && go test ./...` | Validators, contract fixtures, stream validation, budget, handlers, CORS |
| Frontend | `cd frontend && pnpm test` | Playback, daily-state derivations, model/storage/schedule, formatting |
| Types | `cd frontend && pnpm typecheck` | Cross-package type contract |
| E2E | Playwright smoke (servers running) | Sample → schedule → run → day seek → events/stacks/results → keyboard |
| Bench | `core/build/bench/factory_bench testdata/schematics/valid-full.json` | 365-day time/events/bytes/RSS |

`make test` runs the first four rows.

## 17. Reading this documentation locally

This page is Markdown source (`docs/architecture.md`) — GitHub renders its Mermaid diagrams natively. To browse it locally with rendered diagrams, serve the `docs/` directory with any static file server and open the viewer page:

```sh
python3 -m http.server 8000 --directory docs
# then visit http://localhost:8000/
```

`docs/index.html` fetches this file and renders it in the browser (Marked + Mermaid via CDN, so diagram rendering needs internet access; the Markdown source itself is the fallback and needs none). No build step and no project dependencies are involved.

## 18. Known limitations

- Durations are constant per part in the compiled model. The `distribution` vocabulary (exponential, normal, empirical, …) and failure models exist as types, but stochastic demand/breakdowns are not yet wired into block behavior.
- The plain `(factory_def, scenario)` simulation path ignores `scenario.demand` and `init_state.wip`, and synthesizes step/resource ids for non-compiler definitions; the compiled-bundle path used by the CLI is the full-fidelity one.
- Buffer mean-wait KPI is reported as 0; other KPIs are exact.
- The demo-event fallback in Go exists only for an empty CLI stream and is always labeled `source: "demo"`; it is not a substitute simulator.
- Everything is sized for a local, single-user demo: no auth, no rate limiting, no persistence beyond browser localStorage, and the Go service spawns one CLI process per run (bounded by timeout and output caps).
