import { GRID_CELLS_PER_AXIS, type GridPosition } from "./grid";
import { pointToPosition, type Grid, type GridPoint } from "./grid";

export interface SimulationBlock extends GridPosition {
  id: string;
  config: SimulationBlockConfig;
}

export interface SimulationBlockConfig {
  name: string;
  capacityPerMinute: number;
  enabled: boolean;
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
    blocks: [
      ...model.blocks,
      {
        id,
        ...position,
        config: {
          name: `Block ${model.blocks.length + 1}`,
          capacityPerMinute: 60,
          enabled: true,
        },
      },
    ],
  };
}

export function moveBlock(
  model: SimulationModel,
  blockId: string,
  position: GridPosition,
): SimulationModel {
  const validPosition =
    Number.isInteger(position.column) &&
    Number.isInteger(position.row) &&
    position.column >= 0 &&
    position.column < GRID_CELLS_PER_AXIS &&
    position.row >= 0 &&
    position.row < GRID_CELLS_PER_AXIS;
  const blockIndex = model.blocks.findIndex((block) => block.id === blockId);

  if (
    blockIndex < 0 ||
    !validPosition ||
    model.blocks.some(
      (block) =>
        block.id !== blockId &&
        block.column === position.column &&
        block.row === position.row,
    )
  ) {
    return model;
  }

  const block = model.blocks[blockIndex];
  if (block.column === position.column && block.row === position.row) {
    return model;
  }

  const blocks = [...model.blocks];
  blocks[blockIndex] = { ...block, ...position };
  return { ...model, blocks };
}

export function deleteBlock(
  model: SimulationModel,
  blockId: string,
): SimulationModel {
  if (!model.blocks.some((block) => block.id === blockId)) {
    return model;
  }

  return {
    blocks: model.blocks.filter((block) => block.id !== blockId),
    wires: model.wires.filter(
      (wire) => wire.from !== blockId && wire.to !== blockId,
    ),
  };
}

export function restoreBlock(
  model: SimulationModel,
  block: SimulationBlock,
  wires: SimulationWire[],
  index = model.blocks.length,
): SimulationModel {
  const validPosition =
    Number.isInteger(block.column) &&
    Number.isInteger(block.row) &&
    block.column >= 0 &&
    block.column < GRID_CELLS_PER_AXIS &&
    block.row >= 0 &&
    block.row < GRID_CELLS_PER_AXIS;
  const blocks = [...model.blocks];
  const wireIds = new Set(model.wires.map((wire) => wire.id));
  const connectionKeys = new Set(
    model.wires.map((wire) =>
      JSON.stringify([wire.from, wire.to].sort()),
    ),
  );

  if (
    !block.id ||
    !validPosition ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > model.blocks.length ||
    model.blocks.some(
      (existing) =>
        existing.id === block.id ||
        (existing.column === block.column && existing.row === block.row),
    )
  ) {
    return model;
  }

  blocks.splice(index, 0, block);

  for (const wire of wires) {
    const connectionKey = JSON.stringify([wire.from, wire.to].sort());
    if (
      !wire.id ||
      wireIds.has(wire.id) ||
      !blocks.some((candidate) => candidate.id === wire.from) ||
      !blocks.some((candidate) => candidate.id === wire.to) ||
      wire.from === wire.to ||
      connectionKeys.has(connectionKey)
    ) {
      return model;
    }
    wireIds.add(wire.id);
    connectionKeys.add(connectionKey);
  }

  return {
    blocks,
    wires: [...model.wires, ...wires],
  };
}

export function updateBlockConfig(
  model: SimulationModel,
  blockId: string,
  updates: Partial<SimulationBlockConfig>,
): SimulationModel {
  const blockIndex = model.blocks.findIndex((block) => block.id === blockId);
  if (blockIndex < 0) {
    return model;
  }

  if (
    updates.capacityPerMinute !== undefined &&
    (!Number.isFinite(updates.capacityPerMinute) ||
      updates.capacityPerMinute < 0)
  ) {
    return model;
  }

  const block = model.blocks[blockIndex];
  const config = { ...block.config, ...updates };
  if (
    config.name === block.config.name &&
    config.capacityPerMinute === block.config.capacityPerMinute &&
    config.enabled === block.config.enabled
  ) {
    return model;
  }

  const blocks = [...model.blocks];
  blocks[blockIndex] = { ...block, config };
  return { ...model, blocks };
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

export function reverseWire(
  model: SimulationModel,
  wireId: string,
): SimulationModel {
  const wireIndex = model.wires.findIndex((wire) => wire.id === wireId);
  if (wireIndex < 0) {
    return model;
  }

  const wires = [...model.wires];
  const wire = wires[wireIndex];
  wires[wireIndex] = { ...wire, from: wire.to, to: wire.from };
  return { ...model, wires };
}

export function deleteWire(
  model: SimulationModel,
  wireId: string,
): SimulationModel {
  if (!model.wires.some((wire) => wire.id === wireId)) {
    return model;
  }

  return {
    ...model,
    wires: model.wires.filter((wire) => wire.id !== wireId),
  };
}
