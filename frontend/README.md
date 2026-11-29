# Frontend workspace

Run these commands from this directory:

| Command               | Description                                                            |
| --------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`            | Build packages, then run package watchers and the web demo             |
| `pnpm dev:web`        | Build both packages and run the web demo                               |
| `pnpm dev:sim-view`   | Watch and rebuild `@orbit/sim-view`                                    |
| `pnpm dev:simulation-ui` | Build `@orbit/sim-view`, then watch the UI library                  |
| `pnpm build`          | Build all workspace packages in dependency order                       |
| `pnpm build:web`      | Build both packages, then build the web demo                           |
| `pnpm build:sim-view` | Build `@orbit/sim-view`                                                |
| `pnpm build:simulation-ui` | Build `@orbit/sim-view` and `@orbit/simulation-ui`                 |
| `pnpm test`          | Run the simulation logic tests                                         |
| `pnpm typecheck`     | Typecheck the logic, UI, and web packages                              |
| `pnpm clean`         | Remove package and Next.js build output                                |
| `pnpm start`          | Start the production web app                                           |

## Simulation UI

The Next.js app is a demo shell around the reusable `@orbit/simulation-ui`
component library. That package exports the simulation demo, grid, inspectors,
mode and playback controls, frame, and tooltips. It depends on
`@orbit/sim-view` for platform-neutral model, event, and playback logic.
Build the component package and its logic dependency with
`pnpm build:simulation-ui` before consuming it directly.

In Edit mode, left-click an empty cell to add a block and right-click two
blocks to connect them. Hover or click a block to inspect its statistics and
edit its configuration. Use the inspector's move action to relocate a block
to an empty cell, or delete it and its connected wires after confirming.

The UI package uses Tailwind utility classes. The demo app includes the
workspace package source in Tailwind scanning via `app/globals.css`; consumers
using Tailwind CSS v4 should add their installed package build to scanning,
for example `@source "../node_modules/@orbit/simulation-ui/dist";`.

The UI package exports a Radix-based tooltip system. Wrap an app with
`TooltipProvider` and compose `Tooltip`, `TooltipTrigger`, and `TooltipContent`
for new tooltips.

The `@orbit/sim-view` package validates run responses and exposes a
time-based playback state model for simulation events. The demo UI supports
play/pause, restart, seeking, and 0.25x–4x playback speed. At 1x, playback
advances 10 simulation ticks per real second.
