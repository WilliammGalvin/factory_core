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

The Next.js app is a thin shell around the reusable `@orbit/simulation-ui`
component library. Its ready-to-use `FactorySimulationEditor` component
includes the grid, inspectors, mode and playback controls, palette, and storage
workflow. The package also exports those pieces individually, plus tooltips.
It depends on `@orbit/sim-view` for platform-neutral model, event, and playback
logic. Use the editor directly with
`import { FactorySimulationEditor } from "@orbit/simulation-ui"`; its
`runEndpoint` and `verifyEndpoint` props are optional and default to
`/api/v1/runs` and `/api/v1/verify`. The Settings button stores
verification-on-save, sample replacement confirmation, and default playback
speed preferences in browser storage. Build the component package and its
logic dependency with
`pnpm build:simulation-ui` before consuming it directly.

In Edit mode, left-click an empty cell to add a block and right-click two
blocks to connect them. Hover or click a block to inspect its statistics and
edit its configuration. Drag a block to move it to an empty cell, or use the
inspector's move action to pick its destination. Delete it and its connected
wires from the inspector after confirming. Select a machine type in the
inspector: Sources produce raw material, Assemblers transform an input item
into an output item, Buffers store material, and Destinations consume output.
Click a connection to configure its transport delay in simulation ticks.

Use **Save** (or **Ctrl+S**) in the top toolbar to cache the current grid and
saved block and part configurations in this browser; the latest saved design
is restored on startup. **Clear grid** asks for confirmation before removing
blocks and connections. Save an edited block as a reusable configuration with
the inspector's bookmark button, then select its configuration in the tray
and click an empty grid cell to place it. Select a block and use **Copy** or
**Ctrl+C**, then **Ctrl+V** to place a configured duplicate in the nearest
free cell. Press **Esc** to cancel a connection or template placement.
For a ready-to-run walkthrough, click **Load sample**, switch to **Run**,
then press **Play**. Machine tiles change color as processing starts and
finishes, and the workpiece travels along the connections between machines.

The top toolbar contains **Load sample**, **Save**, **Clear grid**, the
light/dark theme toggle, and **Settings** beside the Edit/View/Run controls.
Settings are stored in this browser and include dark mode, design verification
on save, confirmation before replacing the grid with the sample, and the default
playback speed. Dark mode also changes the surrounding demo page. The bottom
palette switches between **Block palette** and **Parts**. The block
view holds default Source, Assembler, Buffer, and Destination types alongside
your saved block configurations. Select a palette entry and click an empty
grid cell to place it. Use **Add block type** to create a named, reusable block
configuration with one of those functions. The Parts view lists saved part
configurations; **Add part** opens a dialog to name and configure a reusable
Source, Processor, Buffer, or Sink part. In **Part editor**, blocks can only
select saved part configurations; use **New part** to create and save one, and
it is automatically assigned to the block being edited. Changes are included in
saved designs and submitted schematics.

Block fills and borders identify their functional type (cyan Source, violet
Assembler, amber Buffer, green Destination). Connection colors are assigned
independently from a varied color palette, so they remain distinguishable from
the machine roles.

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
advances 10 simulation ticks per real second. Until the simulation runner is
implemented, the Go API provides a deterministic sample event cycle when the
CLI returns no events; this release demonstrates the editor and playback
workflow, not production scheduling or throughput calculations.
