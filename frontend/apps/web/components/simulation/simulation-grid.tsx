import { useRef, type MouseEvent } from "react";
import {
  createGrid,
  getGridPosition,
  positionToPoint,
  SimulationState,
  type GridPosition,
  type SimulationModel,
} from "@orbit/sim-view";

const GRID = createGrid();
const CONNECTION_COLORS = [
  "#0072B2",
  "#D55E00",
  "#009E73",
  "#CC79A7",
  "#E69F00",
  "#56B4E9",
];

export interface SimulationGridProps {
  model: SimulationModel;
  state: SimulationState;
  pendingSourceId: string | null;
  onPlace(position: GridPosition): void;
  onWireBlock(blockId: string): void;
  onCancelWire(): void;
}

export function SimulationGrid({
  model,
  state,
  pendingSourceId,
  onPlace,
  onWireBlock,
  onCancelWire,
}: SimulationGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const half = GRID.extent / 2;
  const interactive = state === SimulationState.Edit;
  const pendingSource = model.blocks.find(
    (block) => block.id === pendingSourceId,
  );
  const pendingPoint = pendingSource
    ? positionToPoint(pendingSource, GRID)
    : undefined;

  function getPositionFromClientPoint(clientX: number, clientY: number) {
    const bounds = gridRef.current?.getBoundingClientRect();

    if (!bounds) {
      return undefined;
    }

    return getGridPosition(
      {
        x: clientX - bounds.left - bounds.width / 2,
        y: clientY - bounds.top - bounds.height / 2,
      },
      GRID,
    );
  }

  function handleGridClick(event: MouseEvent<HTMLDivElement>) {
    if (!interactive || event.button !== 0) {
      return;
    }

    const position = getPositionFromClientPoint(event.clientX, event.clientY);
    if (position) {
      onPlace(position);
    }
  }

  function handleContextMenu(event: MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    if (pendingSourceId) {
      onCancelWire();
    }
  }

  return (
    <div
      ref={gridRef}
      data-simulation-grid
      data-sim-state={state}
      onClick={handleGridClick}
      onContextMenu={handleContextMenu}
      className={`relative h-[600px] w-[800px] overflow-hidden border border-neutral-300 bg-white ${
        interactive ? "cursor-crosshair" : "cursor-default"
      }`}
    >
      <svg
        width={GRID.extent}
        height={GRID.extent}
        viewBox={`${-half} ${-half} ${GRID.extent} ${GRID.extent}`}
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      >
        <g
          stroke="#64748B"
          strokeWidth={1}
          strokeOpacity={0.14}
          shapeRendering="crispEdges"
        >
          {GRID.lines.map((line, i) => (
            <line key={i} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
          ))}
        </g>
        {model.wires.map((wire, index) => {
          const fromBlock = model.blocks.find(
            (block) => block.id === wire.from,
          );
          const toBlock = model.blocks.find((block) => block.id === wire.to);

          if (!fromBlock || !toBlock) {
            return null;
          }

          const from = positionToPoint(fromBlock, GRID);
          const to = positionToPoint(toBlock, GRID);

          return (
            <path
              key={wire.id}
              d={`M ${from.x} ${from.y} L ${to.x} ${to.y}`}
              fill="none"
              stroke={CONNECTION_COLORS[index % CONNECTION_COLORS.length]}
              strokeWidth={3}
              strokeLinecap="round"
              opacity={0.9}
            />
          );
        })}
        {pendingPoint && (
          <circle
            cx={pendingPoint.x}
            cy={pendingPoint.y}
            r={14}
            fill="none"
            stroke="#0072B2"
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        )}
      </svg>

      {model.blocks.map((block, index) => {
        const point = positionToPoint(block, GRID);
        const color = CONNECTION_COLORS[index % CONNECTION_COLORS.length];
        const selected = block.id === pendingSourceId;

        return (
          <button
            key={block.id}
            type="button"
            aria-label={`Block ${index + 1}, at column ${block.column + 1}, row ${block.row + 1}`}
            title={
              interactive
                ? "Right-click to start or complete a wire"
                : `Block ${index + 1}`
            }
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (interactive) {
                onWireBlock(block.id);
              }
            }}
            style={{
              left: `calc(50% + ${point.x}px)`,
              top: `calc(50% + ${point.y}px)`,
              borderColor: color,
              boxShadow: selected ? `0 0 0 3px ${color}40` : undefined,
            }}
            className="absolute z-[1] flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md border-2 bg-white text-[10px] font-semibold text-neutral-800 shadow-sm transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
          >
            {String(index + 1).padStart(2, "0")}
          </button>
        );
      })}

      <div
        aria-live="polite"
        className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-lg border border-neutral-200 bg-white/95 px-3 py-2 text-xs text-neutral-600 shadow-sm"
      >
        {!interactive
          ? "Switch to Edit to change the simulation"
          : pendingSource
            ? "Right-click another block to wire · right-click empty space to cancel"
            : "Left-click to place a block · right-click two blocks to wire them"}
      </div>
    </div>
  );
}
