# Frontend workspace

Run these commands from this directory:

| Command               | Description                                                            |
| --------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`            | Build `@orbit/sim-view`, then run its watcher and the web app together |
| `pnpm dev:web`        | Build `@orbit/sim-view` and run the web app                            |
| `pnpm dev:sim-view`   | Watch and rebuild `@orbit/sim-view`                                    |
| `pnpm build`          | Build all workspace packages in dependency order                       |
| `pnpm build:web`      | Build `@orbit/sim-view`, then build the web app                        |
| `pnpm build:sim-view` | Build `@orbit/sim-view`                                                |
| `pnpm start`          | Start the production web app                                           |

## Simulation UI

The demo's React components and mode state live in `apps/web`. The
`@orbit/sim-view` package contains only platform-neutral simulation logic such
as the simulation mode enum and grid geometry, so another frontend can reuse
that logic without depending on React or Tailwind.
