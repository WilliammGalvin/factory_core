"use client";

import { useEffect, useRef, useState } from "react";
import {
  advancePlayback,
  connectBlocks,
  createPlaybackState,
  createSimulationModel,
  createSchematic,
  deleteBlock,
  deleteWire,
  getPlaybackStartTime,
  parseSimulationRunResult,
  moveBlock,
  placeBlock,
  restoreBlock,
  reverseWire,
  SimulationState,
  seekPlayback,
  setPlaybackPlaying,
  setPlaybackSpeed,
  updateBlockConfig,
  type SimulationBlock,
  type SimulationPlaybackState,
  type SimulationWire,
  type GridPosition,
} from "@orbit/sim-view";
import {
  BlockInspector,
  type InspectedConnection,
} from "./block-inspector";
import { ConnectionInspector } from "./connection-inspector";
import { SimulationFrame } from "./simulation-frame";
import { SimulationGrid } from "./simulation-grid";
import { SimulationModeControl } from "./simulation-mode-control";
import type { RunFeedback } from "./simulation-mode-control";

type BlockUndoAction =
  | { type: "remove"; blockId: string }
  | {
      type: "restore";
      block: SimulationBlock;
      index: number;
      wires: SimulationWire[];
    };

export interface SimulationDemoProps {
  runEndpoint?: string;
}

export function SimulationDemo({
  runEndpoint = "/api/v1/runs",
}: SimulationDemoProps) {
  const [state, setState] = useState(SimulationState.Edit);
  const [model, setModel] = useState(createSimulationModel);
  const modelRef = useRef(model);
  const runRequestInFlight = useRef(false);
  const [runFeedback, setRunFeedback] = useState<RunFeedback | null>(null);
  const [playback, setPlayback] = useState<SimulationPlaybackState | null>(null);
  const blockUndoStack = useRef<BlockUndoAction[]>([]);
  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [movingBlockId, setMovingBlockId] = useState<string | null>(null);
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const nextBlockId = useRef(1);
  const nextWireId = useRef(1);
  const inspectedBlockId = movingBlockId ?? hoveredBlockId ?? selectedBlockId;
  const inspectedBlockIndex = model.blocks.findIndex(
    (block) => block.id === inspectedBlockId,
  );
  const inspectedBlock = model.blocks[inspectedBlockIndex];
  const inspectedWire =
    movingBlockId || hoveredBlockId
      ? undefined
      : model.wires.find((wire) => wire.id === selectedWireId);

  useEffect(() => {
    if (!playback?.isPlaying) {
      return;
    }

    let previousFrame = performance.now();
    const timer = window.setInterval(() => {
      const currentFrame = performance.now();
      const elapsedMilliseconds = currentFrame - previousFrame;
      previousFrame = currentFrame;
      setPlayback((current) =>
        current ? advancePlayback(current, elapsedMilliseconds) : current,
      );
    }, 50);

    return () => window.clearInterval(timer);
  }, [playback?.isPlaying]);

  const wireFromBlock = inspectedWire
    ? model.blocks.find((block) => block.id === inspectedWire.from)
    : undefined;
  const wireToBlock = inspectedWire
    ? model.blocks.find((block) => block.id === inspectedWire.to)
    : undefined;
  const connectedConnections: InspectedConnection[] = inspectedBlock
    ? model.wires
        .filter(
          (wire) =>
            wire.from === inspectedBlock.id || wire.to === inspectedBlock.id,
        )
        .map((wire) => {
          const connectedBlockId =
            wire.from === inspectedBlock.id ? wire.to : wire.from;
          const fromBlock = model.blocks.find(
            (block) => block.id === wire.from,
          );
          const toBlock = model.blocks.find((block) => block.id === wire.to);
          const connectedBlock = model.blocks.find(
            (block) => block.id === connectedBlockId,
          );
          if (!fromBlock || !toBlock || !connectedBlock) {
            return undefined;
          }
          return {
            wireId: wire.id,
            connectedBlockId,
            connectedBlockName: connectedBlock.config.name,
            fromName: fromBlock.config.name,
            toName: toBlock.config.name,
          };
        })
        .filter(
          (connection): connection is InspectedConnection =>
            connection !== undefined,
        )
    : [];

  function commitModel(nextModel: typeof model) {
    modelRef.current = nextModel;
    setModel(nextModel);
  }

  useEffect(() => {
    function handleUndo(event: KeyboardEvent) {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z"
      ) {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest("input, textarea, select, [role='textbox'], dialog"))
        ) {
          return;
        }

        const action =
          blockUndoStack.current[blockUndoStack.current.length - 1];
        if (!action) {
          return;
        }

        const current = modelRef.current;
        const nextModel =
          action.type === "remove"
            ? deleteBlock(current, action.blockId)
            : restoreBlock(current, action.block, action.wires, action.index);
        if (nextModel === current) {
          return;
        }

        event.preventDefault();
        blockUndoStack.current.pop();
        commitModel(nextModel);
        setSelectedBlockId(
          action.type === "remove" ? null : action.block.id,
        );
        setSelectedWireId(null);
        setHoveredBlockId(null);
        setMovingBlockId(null);
        setPendingSourceId(null);
      }
    }

    window.addEventListener("keydown", handleUndo);
    return () => window.removeEventListener("keydown", handleUndo);
  }, []);

  function handlePlace(position: GridPosition) {
    const id = `block-${nextBlockId.current++}`;
    const nextModel = placeBlock(modelRef.current, id, position);
    if (nextModel !== modelRef.current) {
      blockUndoStack.current.push({ type: "remove", blockId: id });
      commitModel(nextModel);
    }
  }

  function handleMoveBlock(position: GridPosition) {
    if (!movingBlockId) {
      return;
    }

    const current = modelRef.current;
    const updated = moveBlock(current, movingBlockId, position);
    if (updated !== current) {
      commitModel(updated);
      setMovingBlockId(null);
      setHoveredBlockId(null);
      setSelectedBlockId(movingBlockId);
    }
  }

  function handleDeleteBlock() {
    if (!inspectedBlock) {
      return;
    }

    const current = modelRef.current;
    const block = current.blocks.find(
      (candidate) => candidate.id === inspectedBlock.id,
    );
    if (!block) {
      return;
    }

    const blockId = block.id;
    const connectedWires = current.wires.filter(
      (wire) => wire.from === blockId || wire.to === blockId,
    );
    const nextModel = deleteBlock(current, blockId);
    if (nextModel === current) {
      return;
    }
    blockUndoStack.current.push({
      type: "restore",
      block,
      index: current.blocks.indexOf(block),
      wires: connectedWires,
    });
    commitModel(nextModel);
    setSelectedBlockId((current) => (current === blockId ? null : current));
    setHoveredBlockId((current) => (current === blockId ? null : current));
    setMovingBlockId((current) => (current === blockId ? null : current));
    setPendingSourceId((current) => (current === blockId ? null : current));
  }

  function handleWireBlock(blockId: string) {
    if (!pendingSourceId) {
      setPendingSourceId(blockId);
      return;
    }

    if (pendingSourceId !== blockId) {
      const wireId = `wire-${nextWireId.current++}`;
      commitModel(
        connectBlocks(
          modelRef.current,
          wireId,
          pendingSourceId,
          blockId,
        ),
      );
    }

    setPendingSourceId(null);
  }

  function clearInspectorHover() {
    setHoveredBlockId(null);
  }

  function closeInspector() {
    setHoveredBlockId(null);
    setSelectedBlockId(null);
    setSelectedWireId(null);
  }

  function handleSelectBlock(blockId: string) {
    setSelectedWireId(null);
    setSelectedBlockId(blockId);
  }

  function handleSelectWire(wireId: string) {
    setHoveredBlockId(null);
    setSelectedBlockId(null);
    setMovingBlockId(null);
    setPendingSourceId(null);
    setSelectedWireId(wireId);
  }

  function handleReverseWire() {
    if (!inspectedWire) {
      return;
    }

    commitModel(reverseWire(modelRef.current, inspectedWire.id));
  }

  function handleDeleteWire() {
    if (!inspectedWire) {
      return;
    }

    commitModel(deleteWire(modelRef.current, inspectedWire.id));
    setSelectedWireId(null);
  }

  async function handleModeChange(nextState: SimulationState) {
    setState(nextState);
    setPendingSourceId(null);
    setMovingBlockId(null);
    if (nextState !== SimulationState.Running || runRequestInFlight.current) {
      return;
    }

    runRequestInFlight.current = true;
    setPlayback(null);
    setRunFeedback({ status: "submitting", message: "Submitting schematic…" });

    try {
      const response = await fetch(runEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schematic: createSchematic(modelRef.current) }),
      });

      const result: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : `Run request failed with status ${response.status}.`;
        throw new Error(message);
      }

      const runResult = parseSimulationRunResult(result);

      setRunFeedback({
        status: "completed",
        message: "Run response received.",
      });
      setPlayback(createPlaybackState(runResult.events));
    } catch (error) {
      setRunFeedback({
        status: "error",
        message:
          error instanceof Error ? error.message : "Simulation run failed.",
      });
    } finally {
      runRequestInFlight.current = false;
    }
  }

  return (
    <SimulationFrame state={state}>
      <div
        onMouseLeave={clearInspectorHover}
        className="absolute left-1/2 top-14 bottom-24 flex w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 min-h-0 items-center justify-center gap-4"
      >
        <SimulationGrid
          model={model}
          state={state}
          pendingSourceId={pendingSourceId}
          movingBlockId={movingBlockId}
          activeBlockId={inspectedBlock?.id ?? null}
          activeWireId={selectedWireId}
          onPlace={handlePlace}
          onMoveBlock={handleMoveBlock}
          onWireBlock={handleWireBlock}
          onSelectBlock={handleSelectBlock}
          onSelectWire={handleSelectWire}
          onHoverBlock={setHoveredBlockId}
          onCancelWire={() => setPendingSourceId(null)}
        />
        {inspectedWire && wireFromBlock && wireToBlock ? (
          <ConnectionInspector
            fromBlock={wireFromBlock}
            toBlock={wireToBlock}
            editable={state === SimulationState.Edit}
            onClose={closeInspector}
            onDelete={handleDeleteWire}
            onReverse={handleReverseWire}
            onSelectBlock={handleSelectBlock}
          />
        ) : (
          <BlockInspector
            block={inspectedBlock ?? null}
            blockNumber={inspectedBlock ? inspectedBlockIndex + 1 : null}
            totalBlocks={model.blocks.length}
            connectedConnections={connectedConnections}
            editable={state === SimulationState.Edit}
            moveMode={Boolean(
              inspectedBlock && movingBlockId === inspectedBlock.id,
            )}
            onChange={
              inspectedBlock
                ? (updates) =>
                    commitModel(
                      updateBlockConfig(
                        modelRef.current,
                        inspectedBlock.id,
                        updates,
                      ),
                    )
                : undefined
            }
            onClose={closeInspector}
            onDelete={handleDeleteBlock}
            onSelectBlock={handleSelectBlock}
            onSelectWire={handleSelectWire}
            onMoveModeChange={(enabled) => {
              if (!inspectedBlock) {
                return;
              }
              setMovingBlockId(enabled ? inspectedBlock.id : null);
              setPendingSourceId(null);
            }}
          />
        )}
      </div>
      <section
        aria-label="Configuration blocks"
        className="absolute bottom-4 left-1/2 flex h-24 w-[min(1104px,calc(100%-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-dashed border-neutral-300 bg-white/70"
      >
        <div className="flex h-9 shrink-0 items-center border-b border-neutral-200/80 px-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Configuration blocks
          </h2>
        </div>
        <div
          aria-label="Empty configuration block tray"
          className="flex flex-1 items-center justify-center text-xs text-neutral-400"
        >
          Config blocks will appear here
        </div>
      </section>
      <SimulationModeControl
        state={state}
        runFeedback={runFeedback}
        playback={playback}
        onPlaybackToggle={() =>
          setPlayback((current) =>
            current
              ? setPlaybackPlaying(current, !current.isPlaying)
              : current,
          )
        }
        onPlaybackSeek={(time) =>
          setPlayback((current) => (current ? seekPlayback(current, time) : current))
        }
        onPlaybackRestart={() =>
          setPlayback((current) =>
            current
              ? seekPlayback(current, getPlaybackStartTime(current))
              : current,
          )
        }
        onPlaybackSpeedChange={(speed) =>
          setPlayback((current) =>
            current ? setPlaybackSpeed(current, speed) : current,
          )
        }
        onStateChange={handleModeChange}
      />
    </SimulationFrame>
  );
}
