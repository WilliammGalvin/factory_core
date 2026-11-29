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
that logic without depending on React or Tailwind. In Edit mode, left-click an
empty cell to add a block and right-click two blocks to connect them. Hover or
click a block to inspect its statistics and edit its configuration. Use the
inspector's move action to relocate a block to an empty cell, or delete it and
its connected wires after confirming.

The web app uses a shared Radix-based tooltip system from
`apps/web/components/ui/tooltip.tsx`. Wrap the app with `TooltipProvider` and
compose `Tooltip`, `TooltipTrigger`, and `TooltipContent` for new tooltips.
