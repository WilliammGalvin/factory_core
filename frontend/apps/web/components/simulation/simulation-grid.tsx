import { createGrid, type SimulationState } from "@orbit/sim-view";

const GRID = createGrid();

export interface SimulationGridProps {
  state: SimulationState;
}

export function SimulationGrid({ state }: SimulationGridProps) {
  const half = GRID.extent / 2;

  return (
    <div
      data-sim-state={state}
      className="relative h-[600px] w-[800px] overflow-hidden border border-neutral-300 bg-white"
    >
      <svg
        width={GRID.extent}
        height={GRID.extent}
        viewBox={`${-half} ${-half} ${GRID.extent} ${GRID.extent}`}
        aria-hidden
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      >
        <g
          stroke="currentColor"
          strokeWidth={1}
          strokeOpacity={0.15}
          shapeRendering="crispEdges"
        >
          {GRID.lines.map((line, i) => (
            <line key={i} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
          ))}
        </g>
      </svg>
    </div>
  );
}
