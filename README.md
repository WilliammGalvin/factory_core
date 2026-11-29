# factory_core

Contains the frontend and C++ simulation core.

## Frontend run API

The frontend schematic format and `POST /api/v1/runs` contract are defined in
[frontend/apps/web/openapi.yaml](frontend/apps/web/openapi.yaml). Run requests
flow from the browser through the same-origin Next.js route to the Go API, which
validates the schematic and launches the C++ CLI without a shell. Go passes
the JSON to the CLI over stdin so larger valid schematics do not hit operating
system command-line argument limits.

Set `FACTORY_SIMULATOR_CLI` to the absolute path of `factory_cli` and optionally
set `FACTORY_API_ADDR` (defaults to `:8080`) and `FACTORY_ALLOWED_ORIGIN`
(for example `http://localhost:3000`) in the Go service environment. Start the
middleware from [backend/](backend) with:

```sh
cd backend
go run .
```

Set `NEXT_PUBLIC_FACTORY_GO_API_URL` in the frontend environment to the Go API
base URL (the example uses `http://127.0.0.1:8080`). The browser then calls the
Go API directly, with CORS restricted to `FACTORY_ALLOWED_ORIGIN`. The provided
[frontend/apps/web/.env.example](frontend/apps/web/.env.example) can be copied
to `frontend/apps/web/.env.local`. If the public URL is unset, the Next.js
same-origin route proxies to Go; configure `FACTORY_GO_API_URL` on the Next.js
server for that deployment.

The CLI writes one simulation event per stdout NDJSON line, with `seq`,
simulation `time`, event `type`, and a type-specific `payload`; diagnostics
belong on stderr. Go validates the complete stream and returns it as an
`events` array for the frontend timeline. Until the simulation runner is
implemented, the CLI validates the schematic, exits successfully, and emits no
events; the frontend reports that no events are available yet.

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
`factory::schematic`. The Go middleware uses stdin mode. The
`factory::to_ndjson` serializer prepares collected `log_record` values for the
event stream; no completed run or events are claimed until a simulation runner
produces them.
