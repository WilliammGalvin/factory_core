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
  parts: FactoryPart[];
}

export const FACTORY_PART_TYPES = [
  "source",
  "processor",
  "buffer",
  "sink",
] as const;

export type FactoryPartType = (typeof FACTORY_PART_TYPES)[number];

export type FactoryPart =
  | {
      type: "source";
      item: string;
      quantityPerCycle: number;
      intervalTicks: number;
    }
  | {
      type: "processor";
      inputItem: string;
      outputItem: string;
      processingTicks: number;
      scrapPercent: number;
    }
  | {
      type: "buffer";
      item: string;
      capacity: number;
      initialStock: number;
    }
  | {
      type: "sink";
      item: string;
      quantityPerCycle: number;
    };

export interface PartTemplate {
  id: string;
  name: string;
  part: FactoryPart;
}

export function createFactoryPart(type: FactoryPartType): FactoryPart {
  switch (type) {
    case "source":
      return {
        type,
        item: "raw-material",
        quantityPerCycle: 1,
        intervalTicks: 10,
      };
    case "processor":
      return {
        type,
        inputItem: "raw-material",
        outputItem: "widget",
        processingTicks: 5,
        scrapPercent: 0,
      };
    case "buffer":
      return { type, item: "widget", capacity: 100, initialStock: 0 };
    case "sink":
      return { type, item: "widget", quantityPerCycle: 1 };
  }
}

export function areFactoryPartsValid(parts: readonly FactoryPart[]): boolean {
  return (
    new Set(parts.map((part) => part.type)).size === parts.length &&
    parts.every(isFactoryPartValid)
  );
}

export function isFactoryPartValid(value: unknown): value is FactoryPart {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const part = value as Record<string, unknown>;
  const nonEmptyString = (field: unknown) =>
    typeof field === "string" && field.trim().length > 0;
  const positiveInteger = (field: unknown) =>
    typeof field === "number" && Number.isSafeInteger(field) && field > 0;
  const nonNegativeInteger = (field: unknown) =>
    typeof field === "number" && Number.isSafeInteger(field) && field >= 0;

  switch (part.type) {
    case "source":
      return (
        nonEmptyString(part.item) &&
        positiveInteger(part.quantityPerCycle) &&
        positiveInteger(part.intervalTicks)
      );
    case "processor":
      return (
        nonEmptyString(part.inputItem) &&
        nonEmptyString(part.outputItem) &&
        part.inputItem !== part.outputItem &&
        positiveInteger(part.processingTicks) &&
        typeof part.scrapPercent === "number" &&
        Number.isFinite(part.scrapPercent) &&
        part.scrapPercent >= 0 &&
        part.scrapPercent <= 100
      );
    case "buffer":
      return (
        nonEmptyString(part.item) &&
        positiveInteger(part.capacity) &&
        nonNegativeInteger(part.initialStock) &&
        typeof part.capacity === "number" &&
        typeof part.initialStock === "number" &&
        part.initialStock <= part.capacity
      );
    case "sink":
      return (
        nonEmptyString(part.item) && positiveInteger(part.quantityPerCycle)
      );
    default:
      return false;
  }
}

const DEFAULT_HORIZON_DAYS = 365;

/**
 * Validates an optional run scenario against the same bounds the Go API
 * and CLI enforce (KTD9): every top-level field is optional and absent
 * fields take defaults (horizonDays 365, warmupDays 0, seed 1), so
 * warmupDays and order releaseDays are checked against the effective
 * horizon. Unknown keys at any level are rejected. When `blockIds` is
 * given, every calendar blockId must reference a known block.
 */
export function isScheduleValid(
  value: unknown,
  blockIds?: ReadonlySet<string> | readonly string[],
): value is SimulationSchedule {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const schedule = value as Record<string, unknown>;
  const hasOnlyKeys = (record: Record<string, unknown>, keys: string[]) =>
    Object.keys(record).every((key) => keys.includes(key));
  const safeInteger = (field: unknown): field is number =>
    typeof field === "number" && Number.isSafeInteger(field);
  const nonEmptyString = (field: unknown) =>
    typeof field === "string" && field.trim().length > 0;

  if (
    !hasOnlyKeys(schedule, [
      "horizonDays",
      "warmupDays",
      "seed",
      "orders",
      "calendars",
    ])
  ) {
    return false;
  }

  let horizonDays = DEFAULT_HORIZON_DAYS;
  const horizonRaw = schedule.horizonDays;
  if (horizonRaw !== undefined) {
    if (!safeInteger(horizonRaw) || horizonRaw < 1) {
      return false;
    }
    horizonDays = horizonRaw;
  }
  let warmupDays = 0;
  const warmupRaw = schedule.warmupDays;
  if (warmupRaw !== undefined) {
    if (!safeInteger(warmupRaw)) {
      return false;
    }
    warmupDays = warmupRaw;
  }
  if (warmupDays < 0 || warmupDays >= horizonDays) {
    return false;
  }
  const seedRaw = schedule.seed;
  if (seedRaw !== undefined) {
    if (!safeInteger(seedRaw) || seedRaw < 0) {
      return false;
    }
  }

  if (schedule.orders !== undefined) {
    if (!Array.isArray(schedule.orders)) {
      return false;
    }
    const orderIds = new Set<string>();
    for (const rawOrder of schedule.orders) {
      if (
        typeof rawOrder !== "object" ||
        rawOrder === null ||
        Array.isArray(rawOrder)
      ) {
        return false;
      }
      const order = rawOrder as Record<string, unknown>;
      const quantity = order.quantity;
      const releaseDay = order.releaseDay;
      const dueDay = order.dueDay;
      const priority = order.priority;
      if (
        !hasOnlyKeys(order, [
          "id",
          "item",
          "quantity",
          "releaseDay",
          "dueDay",
          "priority",
        ]) ||
        !nonEmptyString(order.id) ||
        orderIds.has(order.id as string) ||
        !nonEmptyString(order.item) ||
        !safeInteger(quantity) ||
        quantity < 1 ||
        !safeInteger(releaseDay) ||
        releaseDay < 0 ||
        releaseDay >= horizonDays ||
        (dueDay !== undefined &&
          (!safeInteger(dueDay) || dueDay < releaseDay)) ||
        (priority !== undefined && !safeInteger(priority))
      ) {
        return false;
      }
      orderIds.add(order.id as string);
    }
  }

  if (schedule.calendars !== undefined) {
    if (!Array.isArray(schedule.calendars)) {
      return false;
    }
    const knownBlockIds =
      blockIds === undefined
        ? undefined
        : blockIds instanceof Set
          ? blockIds
          : new Set(blockIds);
    const calendarBlockIds = new Set<string>();
    for (const rawCalendar of schedule.calendars) {
      if (
        typeof rawCalendar !== "object" ||
        rawCalendar === null ||
        Array.isArray(rawCalendar)
      ) {
        return false;
      }
      const calendar = rawCalendar as Record<string, unknown>;
      const periodDays = calendar.periodDays;
      if (
        !hasOnlyKeys(calendar, ["blockId", "periodDays", "windows"]) ||
        calendar.blockId === undefined ||
        periodDays === undefined ||
        calendar.windows === undefined ||
        !nonEmptyString(calendar.blockId) ||
        (knownBlockIds !== undefined &&
          !knownBlockIds.has(calendar.blockId as string)) ||
        calendarBlockIds.has(calendar.blockId as string) ||
        !safeInteger(periodDays) ||
        periodDays < 1 ||
        !Array.isArray(calendar.windows)
      ) {
        return false;
      }
      calendarBlockIds.add(calendar.blockId as string);
      for (const rawWindow of calendar.windows) {
        if (
          typeof rawWindow !== "object" ||
          rawWindow === null ||
          Array.isArray(rawWindow)
        ) {
          return false;
        }
        const window = rawWindow as Record<string, unknown>;
        const startDay = window.startDay;
        const endDay = window.endDay;
        if (
          !hasOnlyKeys(window, ["startDay", "endDay"]) ||
          !safeInteger(startDay) ||
          !safeInteger(endDay) ||
          startDay < 0 ||
          startDay >= endDay ||
          endDay > periodDays
        ) {
          return false;
        }
      }
    }
  }

  return true;
}

export interface SimulationWire {
  id: string;
  from: string;
  to: string;
  delayTicks: number;
}

export interface ScheduleOrder {
  id: string;
  item: string;
  quantity: number;
  releaseDay: number;
  dueDay?: number;
  priority?: number;
}

export interface ScheduleCalendarWindow {
  startDay: number;
  endDay: number;
}

export interface ScheduleCalendar {
  blockId: string;
  periodDays: number;
  windows: ScheduleCalendarWindow[];
}

export interface SimulationSchedule {
  horizonDays?: number;
  warmupDays?: number;
  seed?: number;
  orders: ScheduleOrder[];
  calendars: ScheduleCalendar[];
}

export interface SimulationModel {
  blocks: SimulationBlock[];
  wires: SimulationWire[];
  schedule?: SimulationSchedule;
}

/**
 * Result envelope for model operations that can be rejected. The value is
 * always the next model (the unchanged model on failure) so callers can
 * commit unconditionally after inspecting `ok`.
 */
export interface OperationSuccess<T> {
  ok: true;
  value: T;
}

export interface OperationFailure<T> {
  ok: false;
  reason: string;
  value: T;
}

export type OperationResult<T> = OperationSuccess<T> | OperationFailure<T>;

function operationSuccess<T>(value: T): OperationSuccess<T> {
  return { ok: true, value };
}

function operationFailure<T>(value: T, reason: string): OperationFailure<T> {
  return { ok: false, reason, value };
}

/**
 * Bounded full-model history: each entry is the complete prior model
 * (schedule included because it lives inside the model), so undo/redo is
 * correct across every mutation kind without per-action inverses.
 * The newest {@link MODEL_HISTORY_LIMIT} states are retained.
 */
export const MODEL_HISTORY_LIMIT = 100;

export interface ModelHistory {
  past: SimulationModel[];
  future: SimulationModel[];
}

export function createModelHistory(): ModelHistory {
  return { past: [], future: [] };
}

/** Records the state before a mutation and invalidates any redo branch. */
export function recordModelHistory(
  history: ModelHistory,
  previous: SimulationModel,
): ModelHistory {
  const past = [...history.past, previous];
  if (past.length > MODEL_HISTORY_LIMIT) {
    past.splice(0, past.length - MODEL_HISTORY_LIMIT);
  }
  return { past, future: [] };
}

export function undoModelHistory(
  history: ModelHistory,
  current: SimulationModel,
): { history: ModelHistory; model: SimulationModel } | null {
  const previous = history.past[history.past.length - 1];
  if (!previous) {
    return null;
  }
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
    },
    model: previous,
  };
}

export function redoModelHistory(
  history: ModelHistory,
  current: SimulationModel,
): { history: ModelHistory; model: SimulationModel } | null {
  const next = history.future[history.future.length - 1];
  if (!next) {
    return null;
  }
  const past = [...history.past, current];
  if (past.length > MODEL_HISTORY_LIMIT) {
    past.splice(0, past.length - MODEL_HISTORY_LIMIT);
  }
  return {
    history: { past, future: history.future.slice(0, -1) },
    model: next,
  };
}

export type BlockTemplate = Pick<SimulationBlock, "config"> & {
  id: string;
};

export type BlockType = "source" | "assembler" | "buffer" | "destination";

export type BlockKind = BlockType;

/**
 * Kind-fit mapping used when switching a block's machine type: a machine
 * kind owns exactly one part type. Parts of other types are never dropped;
 * the inspector lists them and lets the user remove them manually.
 */
export const BLOCK_KIND_PART_TYPES: Record<BlockKind, FactoryPartType> = {
  source: "source",
  assembler: "processor",
  buffer: "buffer",
  destination: "sink",
};

export function partTypeForBlockKind(kind: BlockKind): FactoryPartType {
  return BLOCK_KIND_PART_TYPES[kind];
}

export const BLOCK_TYPE_COLORS: Record<
  BlockType | "custom",
  { border: string; background: string; foreground: string }
> = {
  source: {
    border: "#0891B2",
    background: "#CFFAFE",
    foreground: "#155E75",
  },
  assembler: {
    border: "#7C3AED",
    background: "#EDE9FE",
    foreground: "#5B21B6",
  },
  buffer: {
    border: "#D97706",
    background: "#FEF3C7",
    foreground: "#92400E",
  },
  destination: {
    border: "#059669",
    background: "#D1FAE5",
    foreground: "#065F46",
  },
  custom: {
    border: "#64748B",
    background: "#E2E8F0",
    foreground: "#334155",
  },
};

export function getBlockType(config: SimulationBlockConfig): BlockType | "custom" {
  const types = new Set(config.parts.map((part) => part.type));
  if (types.has("source")) return "source";
  if (types.has("processor")) return "assembler";
  if (types.has("buffer")) return "buffer";
  if (types.has("sink")) return "destination";
  return "custom";
}

export function createBlockConfigForType(
  name: string,
  type: BlockType,
): SimulationBlockConfig {
  const partType =
    type === "assembler"
      ? "processor"
      : type === "destination"
        ? "sink"
        : type;
  return {
    name,
    capacityPerMinute: 60,
    enabled: true,
    parts: [createFactoryPart(partType)],
  };
}

export function createSimulationModel(): SimulationModel {
  return { blocks: [], wires: [] };
}

export function createDemoSimulationModel(): SimulationModel {
  return {
    blocks: [
      {
        id: "source",
        column: 54,
        row: 64,
        config: {
          name: "Metal Source",
          capacityPerMinute: 60,
          enabled: true,
          parts: [
            {
              type: "source",
              item: "metal-blank",
              quantityPerCycle: 2,
              intervalTicks: 8,
            },
          ],
        },
      },
      {
        id: "assembler",
        column: 64,
        row: 64,
        config: {
          name: "Assembler",
          capacityPerMinute: 45,
          enabled: true,
          parts: [
            {
              type: "processor",
              inputItem: "metal-blank",
              outputItem: "finished-widget",
              processingTicks: 8,
              scrapPercent: 0,
            },
          ],
        },
      },
      {
        id: "destination",
        column: 74,
        row: 64,
        config: {
          name: "Product Destination",
          capacityPerMinute: 90,
          enabled: true,
          parts: [
            { type: "sink", item: "finished-widget", quantityPerCycle: 1 },
          ],
        },
      },
    ],
    wires: [
      { id: "source-to-assembler", from: "source", to: "assembler", delayTicks: 2 },
      { id: "assembler-to-destination", from: "assembler", to: "destination", delayTicks: 3 },
    ],
  };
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
  config?: SimulationBlockConfig,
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
        config: config
          ? { ...config, parts: [...config.parts] }
          : {
              name: `Block ${model.blocks.length + 1}`,
              capacityPerMinute: 60,
              enabled: true,
              parts: [],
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
    ...model,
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
    ...model,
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
    updates.name !== undefined &&
    (typeof updates.name !== "string" || updates.name.trim().length === 0)
  ) {
    return model;
  }
  if (
    updates.capacityPerMinute !== undefined &&
    (!Number.isFinite(updates.capacityPerMinute) ||
      updates.capacityPerMinute < 0)
  ) {
    return model;
  }
  if (
    updates.parts !== undefined &&
    (!Array.isArray(updates.parts) || !areFactoryPartsValid(updates.parts))
  ) {
    return model;
  }

  const block = model.blocks[blockIndex];
  const config = { ...block.config, ...updates };
  if (
    config.name === block.config.name &&
    config.capacityPerMinute === block.config.capacityPerMinute &&
    config.enabled === block.config.enabled &&
    config.parts === block.config.parts
  ) {
    return model;
  }

  const blocks = [...model.blocks];
  blocks[blockIndex] = { ...block, config };
  return { ...model, blocks };
}

export function updateWireDelay(
  model: SimulationModel,
  wireId: string,
  delayTicks: number,
): SimulationModel {
  const wireIndex = model.wires.findIndex((wire) => wire.id === wireId);
  if (
    wireIndex < 0 ||
    !Number.isSafeInteger(delayTicks) ||
    delayTicks < 1
  ) {
    return model;
  }
  if (model.wires[wireIndex].delayTicks === delayTicks) {
    return model;
  }
  const wires = [...model.wires];
  wires[wireIndex] = { ...wires[wireIndex], delayTicks };
  return { ...model, wires };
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
    wires: [...model.wires, { id, from, to, delayTicks: 1 }],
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

function isPositionInsideGrid(position: GridPosition): boolean {
  return (
    Number.isInteger(position.column) &&
    Number.isInteger(position.row) &&
    position.column >= 0 &&
    position.column < GRID_CELLS_PER_AXIS &&
    position.row >= 0 &&
    position.row < GRID_CELLS_PER_AXIS
  );
}

function occupiedCellReason(
  model: SimulationModel,
  position: GridPosition,
  ignoredBlockId?: string,
): string | null {
  const occupant = model.blocks.find(
    (block) =>
      block.id !== ignoredBlockId &&
      block.column === position.column &&
      block.row === position.row,
  );
  if (!occupant) {
    return null;
  }
  return `Cell (${position.column}, ${position.row}) is already occupied by "${occupant.config.name}".`;
}

/** Placement variant that reports why a placement was rejected. */
export function tryPlaceBlock(
  model: SimulationModel,
  id: string,
  position: GridPosition,
  config?: SimulationBlockConfig,
): OperationResult<SimulationModel> {
  if (id.trim().length === 0) {
    return operationFailure(model, "A block id is required.");
  }
  if (!isPositionInsideGrid(position)) {
    return operationFailure(
      model,
      `Position (${position.column}, ${position.row}) is outside the 0-${GRID_CELLS_PER_AXIS - 1} grid.`,
    );
  }
  if (model.blocks.some((block) => block.id === id)) {
    return operationFailure(model, `A block with id "${id}" already exists.`);
  }
  const occupancy = occupiedCellReason(model, position);
  if (occupancy) {
    return operationFailure(model, occupancy);
  }
  return operationSuccess(placeBlock(model, id, position, config));
}

/** Move variant that reports an occupied cell or out-of-grid target. */
export function tryMoveBlock(
  model: SimulationModel,
  blockId: string,
  position: GridPosition,
): OperationResult<SimulationModel> {
  const block = model.blocks.find((candidate) => candidate.id === blockId);
  if (!block) {
    return operationFailure(model, `Block "${blockId}" was not found.`);
  }
  if (!isPositionInsideGrid(position)) {
    return operationFailure(
      model,
      `Position (${position.column}, ${position.row}) is outside the 0-${GRID_CELLS_PER_AXIS - 1} grid.`,
    );
  }
  const occupancy = occupiedCellReason(model, position, blockId);
  if (occupancy) {
    return operationFailure(model, occupancy);
  }
  return operationSuccess(moveBlock(model, blockId, position));
}

/**
 * Connection variant that reports self/duplicate/unknown-endpoint
 * rejections. Duplicate detection is an unordered pair, matching the
 * existing connectBlocks rule.
 */
export function tryConnectBlocks(
  model: SimulationModel,
  id: string,
  from: string,
  to: string,
): OperationResult<SimulationModel> {
  if (id.trim().length === 0) {
    return operationFailure(model, "A connection id is required.");
  }
  if (model.wires.some((wire) => wire.id === id)) {
    return operationFailure(model, `A connection with id "${id}" already exists.`);
  }
  if (!model.blocks.some((block) => block.id === from)) {
    return operationFailure(model, `Connection source "${from}" is not a block on the grid.`);
  }
  if (!model.blocks.some((block) => block.id === to)) {
    return operationFailure(model, `Connection target "${to}" is not a block on the grid.`);
  }
  if (from === to) {
    return operationFailure(model, "A block cannot be connected to itself.");
  }
  const duplicate = model.wires.find(
    (wire) =>
      (wire.from === from && wire.to === to) ||
      (wire.from === to && wire.to === from),
  );
  if (duplicate) {
    const source = model.blocks.find((block) => block.id === duplicate.from);
    const target = model.blocks.find((block) => block.id === duplicate.to);
    return operationFailure(
      model,
      `A connection between "${source?.config.name ?? duplicate.from}" and "${target?.config.name ?? duplicate.to}" already exists.`,
    );
  }
  return operationSuccess(connectBlocks(model, id, from, to));
}

/**
 * Rewires one endpoint of an existing connection, re-validating the
 * endpoint pair (known blocks, no self-link, no duplicate unordered pair).
 */
export function updateWireEndpoints(
  model: SimulationModel,
  wireId: string,
  endpoints: { from?: string; to?: string },
): OperationResult<SimulationModel> {
  const wireIndex = model.wires.findIndex((wire) => wire.id === wireId);
  if (wireIndex < 0) {
    return operationFailure(model, `Connection "${wireId}" was not found.`);
  }
  const wire = model.wires[wireIndex];
  const from = endpoints.from ?? wire.from;
  const to = endpoints.to ?? wire.to;
  if (!model.blocks.some((block) => block.id === from)) {
    return operationFailure(model, `Connection source "${from}" is not a block on the grid.`);
  }
  if (!model.blocks.some((block) => block.id === to)) {
    return operationFailure(model, `Connection target "${to}" is not a block on the grid.`);
  }
  if (from === to) {
    return operationFailure(model, "A connection cannot start and end at the same block.");
  }
  const duplicate = model.wires.find(
    (candidate) =>
      candidate.id !== wireId &&
      ((candidate.from === from && candidate.to === to) ||
        (candidate.from === to && candidate.to === from)),
  );
  if (duplicate) {
    return operationFailure(
      model,
      `A connection between "${from}" and "${to}" already exists.`,
    );
  }
  if (from === wire.from && to === wire.to) {
    return operationSuccess(model);
  }
  const wires = [...model.wires];
  wires[wireIndex] = { ...wire, from, to };
  return operationSuccess({ ...model, wires });
}

/** Human-readable reason a part would be rejected, or null when valid. */
export function factoryPartError(value: unknown): string | null {
  if (isFactoryPartValid(value)) {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "A part must be a source, processor, buffer, or sink configuration.";
  }
  const type = (value as { type?: unknown }).type;
  switch (type) {
    case "source":
      return "Source parts need a non-empty item name, a positive whole-number quantity per cycle, and positive whole-number interval ticks.";
    case "processor":
      return "Processor parts need non-empty input and output item names that differ, positive whole-number processing ticks, and a scrap percentage between 0 and 100.";
    case "buffer":
      return "Buffer parts need a non-empty item name, a positive whole-number capacity, and an initial stock between 0 and the capacity.";
    case "sink":
      return "Sink parts need a non-empty item name and a positive whole-number quantity per cycle.";
    default:
      return "Unknown part type; choose source, processor, buffer, or sink.";
  }
}

/**
 * Adds or replaces the part of the same type on an assigned block. This is
 * the in-place edit path: no named part template is created or modified.
 */
export function upsertBlockPart(
  model: SimulationModel,
  blockId: string,
  part: FactoryPart,
): OperationResult<SimulationModel> {
  const block = model.blocks.find((candidate) => candidate.id === blockId);
  if (!block) {
    return operationFailure(model, `Block "${blockId}" was not found.`);
  }
  const reason = factoryPartError(part);
  if (reason) {
    return operationFailure(model, reason);
  }
  const existingIndex = block.config.parts.findIndex(
    (existing) => existing.type === part.type,
  );
  const parts =
    existingIndex >= 0
      ? block.config.parts.map((existing, index) =>
          index === existingIndex ? part : existing,
        )
      : [...block.config.parts, part];
  return operationSuccess(updateBlockConfig(model, blockId, { parts }));
}

export function removeBlockPart(
  model: SimulationModel,
  blockId: string,
  type: FactoryPartType,
): SimulationModel {
  const block = model.blocks.find((candidate) => candidate.id === blockId);
  if (!block || !block.config.parts.some((part) => part.type === type)) {
    return model;
  }
  return updateBlockConfig(model, blockId, {
    parts: block.config.parts.filter((part) => part.type !== type),
  });
}

/**
 * Switches the block's machine kind while keeping every part whose type
 * fits the kind (fields preserved). Parts that do not fit stay on the
 * block and are flagged by the inspector; nothing is discarded. The
 * "custom" kind is a no-op that leaves all parts in place.
 */
export function switchBlockKind(
  model: SimulationModel,
  blockId: string,
  kind: BlockType | "custom",
): OperationResult<SimulationModel> {
  const block = model.blocks.find((candidate) => candidate.id === blockId);
  if (!block) {
    return operationFailure(model, `Block "${blockId}" was not found.`);
  }
  if (kind === "custom") {
    return operationSuccess(model);
  }
  const targetPartType = partTypeForBlockKind(kind);
  if (block.config.parts.some((part) => part.type === targetPartType)) {
    return operationSuccess(model);
  }
  return operationSuccess(
    updateBlockConfig(model, blockId, {
      parts: [...block.config.parts, createFactoryPart(targetPartType)],
    }),
  );
}

/**
 * Renames a block id and cascades the reference to wires, schedule
 * calendars, and (via the caller) selection state. Blank and duplicate ids
 * are rejected with a reason instead of silently doing nothing.
 */
export function renameBlock(
  model: SimulationModel,
  blockId: string,
  nextId: string,
): OperationResult<SimulationModel> {
  const block = model.blocks.find((candidate) => candidate.id === blockId);
  if (!block) {
    return operationFailure(model, `Block "${blockId}" was not found.`);
  }
  const trimmed = nextId.trim();
  if (trimmed.length === 0) {
    return operationFailure(model, "Block id cannot be blank.");
  }
  if (trimmed === blockId) {
    return operationSuccess(model);
  }
  if (model.blocks.some((candidate) => candidate.id === trimmed)) {
    return operationFailure(model, `A block with id "${trimmed}" already exists.`);
  }
  return operationSuccess({
    ...model,
    blocks: model.blocks.map((candidate) =>
      candidate.id === blockId ? { ...candidate, id: trimmed } : candidate,
    ),
    wires: model.wires.map((wire) => ({
      ...wire,
      from: wire.from === blockId ? trimmed : wire.from,
      to: wire.to === blockId ? trimmed : wire.to,
    })),
    ...(model.schedule
      ? {
          schedule: {
            ...model.schedule,
            calendars: model.schedule.calendars.map((calendar) =>
              calendar.blockId === blockId
                ? { ...calendar, blockId: trimmed }
                : calendar,
            ),
          },
        }
      : {}),
  });
}

function duplicateTemplateName(
  names: readonly { id: string; name: string }[],
  templateId: string,
  nextName: string,
): boolean {
  return names.some(
    (entry) =>
      entry.id !== templateId &&
      entry.name.trim().toLocaleLowerCase() === nextName.toLocaleLowerCase(),
  );
}

/**
 * Renames a part template. Part templates are copied by value when
 * assigned, so this is label-only for blocks: their assigned copies keep
 * their own fields.
 */
export function renamePartTemplate(
  templates: readonly PartTemplate[],
  templateId: string,
  nextName: string,
): OperationResult<PartTemplate[]> {
  const template = templates.find((entry) => entry.id === templateId);
  if (!template) {
    return operationFailure([...templates], "Part template was not found.");
  }
  const trimmed = nextName.trim();
  if (trimmed.length === 0) {
    return operationFailure([...templates], "Template name cannot be blank.");
  }
  if (duplicateTemplateName(templates, templateId, trimmed)) {
    return operationFailure(
      [...templates],
      `A saved part named "${trimmed}" already exists.`,
    );
  }
  if (trimmed === template.name) {
    return operationSuccess([...templates]);
  }
  return operationSuccess(
    templates.map((entry) =>
      entry.id === templateId ? { ...entry, name: trimmed } : entry,
    ),
  );
}

/** Removes only the palette template; assigned block copies are untouched. */
export function deletePartTemplate(
  templates: readonly PartTemplate[],
  templateId: string,
): PartTemplate[] {
  return templates.filter((entry) => entry.id !== templateId);
}

/**
 * Renames a block template. Palette entries are copied into new blocks at
 * placement time, so this is label-only for already-placed blocks.
 */
export function renameBlockTemplate(
  templates: readonly BlockTemplate[],
  templateId: string,
  nextName: string,
): OperationResult<BlockTemplate[]> {
  const template = templates.find((entry) => entry.id === templateId);
  if (!template) {
    return operationFailure([...templates], "Block template was not found.");
  }
  const trimmed = nextName.trim();
  if (trimmed.length === 0) {
    return operationFailure([...templates], "Template name cannot be blank.");
  }
  if (
    templates.some(
      (entry) =>
        entry.id !== templateId &&
        entry.config.name.trim().toLocaleLowerCase() ===
          trimmed.toLocaleLowerCase(),
    )
  ) {
    return operationFailure(
      [...templates],
      `A saved block type named "${trimmed}" already exists.`,
    );
  }
  if (trimmed === template.config.name) {
    return operationSuccess([...templates]);
  }
  return operationSuccess(
    templates.map((entry) =>
      entry.id === templateId
        ? { ...entry, config: { ...entry.config, name: trimmed } }
        : entry,
    ),
  );
}

/** Removes only the palette template; already-placed blocks are untouched. */
export function deleteBlockTemplate(
  templates: readonly BlockTemplate[],
  templateId: string,
): BlockTemplate[] {
  return templates.filter((entry) => entry.id !== templateId);
}
