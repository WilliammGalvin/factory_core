# factory_core

Contains the frontend and C++ simulation core.

## Frontend run API

The frontend schematic format and `POST /api/v1/runs` contract are defined in
[frontend/apps/web/openapi.yaml](frontend/apps/web/openapi.yaml). The Run
control submits the current grid as a versioned JSON schematic to this
same-origin endpoint.

Configure `FACTORY_SIMULATOR_CLI` with the absolute path to the simulator
executable. The API launches it without a shell and passes the schematic as the
value to `--layout-json`. Copy
[frontend/apps/web/.env.example](frontend/apps/web/.env.example) to
`frontend/apps/web/.env.local` and set the executable path. The endpoint returns
the CLI standard output, or an explicit error if the executable is missing or
fails.
