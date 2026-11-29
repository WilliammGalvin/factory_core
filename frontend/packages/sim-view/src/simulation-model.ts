import { GRID_CELLS_PER_AXIS, type GridPosition } from "./grid";
import { pointToPosition, type Grid, type GridPoint } from "./grid";

export interface SimulationBlock extends GridPosition {
  id: string;
}

export interface SimulationWire {
  id: string;
  from: string;
  to: string;
}

export interface SimulationModel {
  blocks: SimulationBlock[];
  wires: SimulationWire[];
}

export function createSimulationModel(): SimulationModel {
  return { blocks: [], wires: [] };
}

export function getGridPosition(
  point: GridPoint,
  grid: Grid,
): GridPosition | undefined {
  return pointToPosition(point, grid);
}

export function placeBlock(
  model: SimulationModel,
  id: string,
  position: GridPosition,
): SimulationModel {
  const validPosition =
    Number.isInteger(position.column) &&
    Number.isInteger(position.row) &&
    position.column >= 0 &&
    position.column < GRID_CELLS_PER_AXIS &&
    position.row >= 0 &&
    position.row < GRID_CELLS_PER_AXIS;

  if (
    !id ||
    !validPosition ||
    model.blocks.some(
      (block) =>
        block.column === position.column && block.row === position.row,
    ) ||
    model.blocks.some((block) => block.id === id)
  ) {
    return model;
  }

  return {
    ...model,
    blocks: [...model.blocks, { id, ...position }],
  };
}

export function connectBlocks(
  model: SimulationModel,
  id: string,
  from: string,
  to: string,
): SimulationModel {
  const hasBothBlocks =
    model.blocks.some((block) => block.id === from) &&
    model.blocks.some((block) => block.id === to);
  const alreadyConnected = model.wires.some(
    (wire) =>
      (wire.from === from && wire.to === to) ||
      (wire.from === to && wire.to === from),
  );

  if (
    !id ||
    from === to ||
    !hasBothBlocks ||
    alreadyConnected ||
    model.wires.some((wire) => wire.id === id)
  ) {
    return model;
  }

  return {
    ...model,
    wires: [...model.wires, { id, from, to }],
  };
}
