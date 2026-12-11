import { useRef } from "react";
import {
  deleteBlock,
  deleteWire,
  restoreBlock,
  type SimulationBlock,
  type SimulationModel,
  type SimulationWire,
} from "@orbit/sim-view";

/**
 * Action-token undo, extracted verbatim from the editor component for
 * this unit (behavior preserved; the history redesign is a later unit).
 * Callers push an inverse token when they mutate the model; `undoLast`
 * applies the most recent token and pops it only when the model actually
 * changes, exactly like the original Ctrl+Z handler.
 */
export type EditorUndoAction =
  | { type: "remove"; blockId: string }
  | {
      type: "restore";
      block: SimulationBlock;
      index: number;
      wires: SimulationWire[];
    }
  | { type: "remove-wire"; wireId: string }
  | { type: "restore-wire"; wire: SimulationWire; index: number };

export interface UndoOutcome {
  action: EditorUndoAction;
  nextModel: SimulationModel;
}

function applyUndoAction(
  action: EditorUndoAction,
  current: SimulationModel,
): SimulationModel {
  if (action.type === "remove") {
    return deleteBlock(current, action.blockId);
  }
  if (action.type === "restore") {
    return restoreBlock(current, action.block, action.wires, action.index);
  }
  if (action.type === "remove-wire") {
    return deleteWire(current, action.wireId);
  }
  const wires = [...current.wires];
  const existingIndex = wires.findIndex((wire) => wire.id === action.wire.id);
  if (existingIndex >= 0) {
    wires[existingIndex] = action.wire;
  } else {
    wires.splice(Math.min(action.index, wires.length), 0, action.wire);
  }
  return { ...current, wires };
}

export function useUndo() {
  const undoStack = useRef<EditorUndoAction[]>([]);

  function pushUndo(action: EditorUndoAction): void {
    undoStack.current.push(action);
  }

  function clearUndo(): void {
    undoStack.current = [];
  }

  function undoLast(current: SimulationModel): UndoOutcome | null {
    const action = undoStack.current[undoStack.current.length - 1];
    if (!action) {
      return null;
    }
    const nextModel = applyUndoAction(action, current);
    if (nextModel === current) {
      return null;
    }
    undoStack.current.pop();
    return { action, nextModel };
  }

  return { pushUndo, clearUndo, undoLast };
}
