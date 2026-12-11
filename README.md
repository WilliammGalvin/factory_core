# factory_core

Contains the frontend and C++ simulation core.

## Run the demo locally

Use the repository Makefile for the shortest setup:

```sh
make setup
make run
```

`make run` builds the C++ CLI, starts the Go API on port 8080, and starts
the Next.js frontend on port 3000. The API and frontend run together until
you press `Ctrl+C`.

Useful Make targets:

```sh
make build        # Build the C++ CLI and frontend
make test         # Run C++, Go, and frontend tests and typechecks
make typecheck    # Typecheck the frontend
make run-api      # Start only the Go API
make run-web      # Start only the frontend
```

The demo requires CMake and a C++ compiler, Go, and Node.js with pnpm. Start
the API and frontend in separate terminals. The allowed origin configured for
the API must exactly match the frontend URL.

Build the simulator CLI:

```sh
cmake -S core -B core/build
cmake --build core/build
```

Start the API from the repository root:

```sh
cd backend
FACTORY_SIMULATOR_CLI="$(realpath ../core/build/cli/factory_cli)" \
FACTORY_ALLOWED_ORIGIN=http://localhost:3000 \
go run .
```

Start the frontend in another terminal:

```sh
cd frontend
pnpm install
cp apps/web/.env.example apps/web/.env.local
pnpm dev:web
```

Open `http://localhost:3000`, choose **Load sample**, open the **Schedule** tab
to set a short horizon (for example 5 days) and any orders, then switch to
**Run**. Playback is day-based: at 1× it advances one simulated day per
second, and the day label, grid, inspector, stacks, and results stay in sync.
**View events** shows the replayed log, **Stacks** opens small multiples per
buffer, and **Results** opens the orders/quality/utilization/stock-out board;
the results strip above the grid keeps the headline totals visible. The design
and saved block/part configurations are stored in browser local storage.
Keyboard shortcuts: **Space**/**K** play-pause, **←**/**→** (or
**,**/**.**) step days, and **Home**/**End** jump to the ends while the run
bar is focused; the grid has arrow-key navigation, **Enter**/**Space** wiring
or placement, and **Delete** removal. The **Keyboard shortcuts** dialog lists
the full map. For the production web build, run `pnpm build:web` and then
`pnpm start` from `frontend`; keep the Go API running with the same allowed
origin.

## Frontend run API

The frontend schematic format and `POST /api/v1/runs` contract are defined in
[backend/openapi.yaml](backend/openapi.yaml). Run requests
flow from the factory simulation editor directly to the Go API, which validates the schematic and
launches the C++ CLI without a shell. Go passes the JSON to the CLI over stdin
so larger valid schematics do not hit operating system command-line argument
limits. The Next.js app contains only the demo shell; reusable simulation
components live in `@orbit/simulation-ui`.

Set `FACTORY_SIMULATOR_CLI` to the absolute path of `factory_cli` and optionally
set `FACTORY_API_ADDR` (defaults to `:8080`) and `FACTORY_ALLOWED_ORIGIN`
(for example `http://localhost:3000`) in the Go service environment. Start the
middleware from [backend/](backend) with:

```sh
cd backend
go run .
```

Set `NEXT_PUBLIC_FACTORY_GO_API_URL` in the frontend environment to the Go API
base URL (the example uses `http://127.0.0.1:8080`). The editor calls the Go
API directly, with CORS restricted to `FACTORY_ALLOWED_ORIGIN`. The provided
[frontend/apps/web/.env.example](frontend/apps/web/.env.example) can be copied
to `frontend/apps/web/.env.local`.

The CLI runs the simulation and writes one event per stdout NDJSON line, with
`seq`, simulation `time` (in days), event `type`, and a type-specific
`payload`; diagnostics belong on stderr. After each simulated day it emits one
`day_snapshot` line with the end-of-day buffer, resource, and job state, and a
simulator stream ends with exactly one trailing `run_summary` record carrying
the C++-computed post-warmup KPI report plus run metadata (seed, horizon,
warmup, hashes). Go validates the complete stream and returns it as an
`events` array, with `source` set to `simulator`. Only if the CLI emits no
events at all does the Go API fall back to a deterministic sample production
cycle, marked `source: demo`; clients use `source` to tell real simulator
output from demo playback (a demo stream has no `run_summary` or day
snapshots). A run request may carry a `scenario` (`horizonDays`, `warmupDays`,
`seed`, `orders`, `calendars`; defaults 365 days, 0, seed 1, empty orders and
calendars), which Go validates and forwards to the CLI wrapped in a
`{"schematic": ..., "scenario": ...}` envelope. `POST /api/v1/runs/estimate`
applies the same validation and returns `{estimatedBytes, budgetBytes}` from
the Go pre-flight estimator without executing; runs whose estimated or actual
NDJSON output exceeds the 16 MiB budget are rejected with `413`. Verification
and run diagnostics are structured `{severity, path, message, blockId?}`
objects (a verify failure maps to `422`), so the UI lists each problem and
links entries to their block.

The frontend library validates that response and provides a day-based playback
model: 0.25x–4x speeds, 1 simulated day per real second at 1x, and seeking
that snaps to whole days with the slider and day label sharing the last
snapshot day as their maximum. The editor adds a Schedule surface
(horizon/warmup/seed, orders, working days), a run-output budget meter driven
by the estimate endpoint, a results strip and results board (orders, scrap,
utilization, stock-outs, WIP), and small-multiple stacks charts. Wire shapes
live in [backend/openapi.yaml](backend/openapi.yaml); the layer map is in
[docs/architecture.md](docs/architecture.md#13-frontend-integration-brief).

## C++ schematic CLI

Build and test the core from the repository root with:

```sh
cmake -S core -B core/build
cmake --build core/build
ctest --test-dir core/build --output-on-failure
```

Test the Go middleware from its module directory with:

```sh
cd backend
go test ./...
```

The `factory_cli --layout-json <json>` and `factory_cli --layout-stdin`
commands validate the versioned frontend schematic and parse it into
`factory::schematic`. Add `--verify` to check that enabled sources have
material-compatible directed routes to destinations, all configured
assemblers can receive their input material, connections carry accepted items,
transport delays are positive, and enabled machines have positive capacity.
The Go API exposes this check at `POST /api/v1/verify`; the editor can run it
before saving when **Verify design on save** is enabled in Settings.
For example:

```sh
factory_cli --verify --layout-stdin < schematic.json
```

Verification prints a success summary and exits `0`, or prints actionable
diagnostics to stderr and exits `1`; malformed schematics and CLI usage errors
exit `2`. Legacy connections without a delay use a one-tick default. The Go middleware uses stdin mode. In run mode (no `--verify`) the CLI simulates
in day ticks and streams NDJSON events plus one `day_snapshot` per day to
stdout; input may be a bare schematic or a `{"schematic": ..., "scenario":
...}` envelope (scenario defaults: horizon 365 days, warmup 0, seed 1).
Benchmark a full 365-day run in-process with:

```sh
core/build/bench/factory_bench testdata/schematics/valid-full.json
```

It prints `wall_seconds`, `events_processed`, `snapshots`, `ndjson_bytes`,
and peak RSS. The `factory::to_ndjson` serializer prepares collected
`log_record` values for the event stream.
