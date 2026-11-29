"use client";

import { useRef, useState } from "react";
import {
  connectBlocks,
  createSimulationModel,
  placeBlock,
  SimulationState,
  type GridPosition,
} from "@orbit/sim-view";
import { SimulationFrame } from "./simulation-frame";
import { SimulationGrid } from "./simulation-grid";
import { SimulationModeControl } from "./simulation-mode-control";

export function SimulationDemo() {
  const [state, setState] = useState(SimulationState.Edit);
  const [model, setModel] = useState(createSimulationModel);
  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null);
  const nextBlockId = useRef(1);
  const nextWireId = useRef(1);

  function handlePlace(position: GridPosition) {
    const id = `block-${nextBlockId.current++}`;
    setModel((current) => placeBlock(current, id, position));
  }

  function handleWireBlock(blockId: string) {
    if (!pendingSourceId) {
      setPendingSourceId(blockId);
      return;
    }

    if (pendingSourceId !== blockId) {
      const wireId = `wire-${nextWireId.current++}`;
      setModel((current) =>
        connectBlocks(
          current,
          wireId,
          pendingSourceId,
          blockId,
        ),
      );
    }

    setPendingSourceId(null);
  }

  return (
    <SimulationFrame state={state}>
      <SimulationGrid
        model={model}
        state={state}
        pendingSourceId={pendingSourceId}
        onPlace={handlePlace}
        onWireBlock={handleWireBlock}
        onCancelWire={() => setPendingSourceId(null)}
      />
      <SimulationModeControl
        state={state}
        onStateChange={(nextState) => {
          setState(nextState);
          setPendingSourceId(null);
        }}
      />
    </SimulationFrame>
  );
}
