# AGENTS.md

## Layout and entrypoints

- `core/` — C++23 CMake project. `core/cli/main.cpp` builds `factory_cli`; the schematic model lives in `core/include/factory/model/schematic.hpp`; `core/src/api/simulator.cpp` drives the day-by-day simulation and snapshots; `core/bench/main.cpp` builds `factory_bench`.
- `backend/` — Go 1.22 `net/http` service in `main.go`. Routes: `GET /healthz`, `POST /api/v1/runs`, `POST /api/v1/verify`, `POST /api/v1/runs/estimate`. It never uses a shell: it launches the CLI with `--layout-stdin` and writes JSON to stdin.
- `frontend/` — pnpm workspace. `packages/sim-view` is platform-neutral TS logic plus vitest tests; `packages/simulation-ui` is the React component library; `apps/web` is a thin Next.js demo shell.

## Commands

The root Makefile wraps the common flows: `make setup`, `make build`, `make test` (C++ + Go + frontend tests and `make typecheck`), `make typecheck`, `make run` (builds the CLI, then starts API on `:8080` and web on `:3000`), `make run-api`, `make run-web`, `make test-core`, `make test-backend`.

```sh
cmake -S core -B core/build && cmake --build core/build
ctest --test-dir core/build --output-on-failure
ctest --test-dir core/build -R factory_schematic_test          # single C++ test

cd backend && go test ./...
cd backend && go test -run TestValidateSchematic ./...         # single Go test

cd frontend && pnpm test
cd frontend && pnpm --filter @orbit/sim-view exec vitest run test/run-events.test.ts  # single test
cd frontend && pnpm typecheck                                  # also part of make test (make typecheck)
core/build/bench/factory_bench testdata/schematics/valid-full.json  # 365-day bench
```

- `@orbit/sim-view` must be built before `@orbit/simulation-ui` or `apps/web`; the web app imports the package `dist`, not its source. `pnpm dev:web`, `pnpm build:web`, and `pnpm typecheck` build dependencies first, but `pnpm --filter web dev` alone fails on a clean tree.
- C++ targets use explicit source lists in `CMakeLists.txt`; add new `.cpp` files there (there is no glob).
- No CI, lint, or formatter config is checked in. `pnpm typecheck`, `go test`, and `ctest` are the static/test gates.

## Contracts and gotchas

- The schematic contract is duplicated in `backend/openapi.yaml` (public spec), `backend/internal/simdomain` (strict pre-CLI validator), `frontend/packages/sim-view/src/schematic.ts`, and the C++ model/parser. Update all of them together. Go rejects unknown fields and enforces exact key sets before invoking the CLI.
- Schema is fixed: `schemaVersion` `"1.0"`, grid `128x128` zero-based, part types `source`/`processor`/`buffer`/`sink`. A missing `delayTicks` defaults to 1 tick in both Go and C++.
- CLI exit codes: `0` success, `1` verification diagnostics (API maps to 422), `2` malformed schematic or usage error. Run mode streams real simulation events; the Go API only synthesizes a deterministic demo event cycle (marked `source: demo`, vs `source: simulator` for CLI output) when the CLI emits nothing at all.
- Simulation time is in days. A run request may carry a `scenario` (`horizonDays`, `warmupDays`, `seed`, `orders`, `calendars`; defaults 365/0/1/[]/[]) forwarded to the CLI as a `{"schematic": ..., "scenario": ...}` envelope; bare schematics get the CLI defaults. The CLI emits one `day_snapshot` event per simulated day (envelope `time` = day). Snapshot jobs created by a source carry `order: "push-<item>"`; `next_step` is the routed processor step id when determinable, else `""`.
- Run output has a 16 MiB budget: the Go API rejects runs whose pre-flight size estimate (or actual CLI output) exceeds it with `413` (the 1 MiB request-body limit is also `413`). `POST /api/v1/runs/estimate` returns the same `{estimatedBytes, budgetBytes}` numbers without executing; the frontend derives the sibling path from its run endpoint and shows them in the budget meter.
- Run streams are NDJSON with exact event envelopes (`seq,time,type,payload`), strictly increasing `seq`, non-decreasing `time`, and exact payload keys per type. See `eventPayloadKeys` in `backend/internal/simdomain/events.go` and `openapi.yaml`. Simulator streams end with exactly one trailing `run_summary` record (`kpis` + `meta`); demo streams have no `run_summary` and no day snapshots.
- Verification and CLI compile/parse diagnostics are structured `{severity,path,message,blockId?}` objects in `errors[]` (verify failures and CLI exit-2 diagnostics map to `422`; Go request-shape violations stay `400`). The UI renders the list and links entries with a `blockId` to the block inspector.
- `@orbit/simulation-ui` consumes its design tokens via the exported `@orbit/simulation-ui/tokens.css` subpath; package consumers must import that stylesheet (the demo does it in `apps/web/app/globals.css`) and keep their Tailwind `@source` pointing at the package `dist`. `FactorySimulationEditor` takes `storage`, `storageKeyPrefix`, and `fetchFn` props for host injection; localStorage and global `fetch` are only used by the default adapters.
- CORS rejects any request carrying an `Origin` header unless it exactly equals `FACTORY_ALLOWED_ORIGIN`; unset also rejects. Keep `localhost` vs `127.0.0.1` consistent with `NEXT_PUBLIC_FACTORY_GO_API_URL`.
- `FACTORY_SIMULATOR_CLI` must be the absolute path to `core/build/cli/factory_cli`; the API returns 503 if it is unset.
- Designs and settings persist in browser localStorage only; the backend has no database.
- Tailwind v4 scans the UI package source via `@source` in `frontend/apps/web/app/globals.css`; consumers using the built package need `@source "../node_modules/@orbit/simulation-ui/dist";`.
- `frontend/apps/web/AGENTS.md` is auto-generated by `next dev`. Next 16 differs from older versions; read `frontend/node_modules/next/dist/docs/` before changing Next code.
