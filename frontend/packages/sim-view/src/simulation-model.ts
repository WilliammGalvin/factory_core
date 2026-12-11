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

export type BlockTemplate = Pick<SimulationBlock, "config"> & {
  id: string;
};

export type BlockType = "source" | "assembler" | "buffer" | "destination";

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
