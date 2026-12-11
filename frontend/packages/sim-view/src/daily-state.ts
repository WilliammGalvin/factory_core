import type {
  DaySnapshotBuffer,
  DaySnapshotJob,
  DaySnapshotPayload,
  DaySnapshotResource,
  DaySnapshotStatus,
  SimulationEvent,
} from "./run-events";

/**
 * Pure derivations over `day_snapshot` events. No React/DOM here: every
 * function takes plain events (or a prebuilt index) and returns plain data,
 * so seeking is a pure lookup — {@link getSnapshotAtDay} for day 5 after
 * seeking 10 -> 5 returns exactly the day-5 snapshot.
 *
 * Memoization: {@link buildDayIndex} and {@link getStacksOverTime} results
 * are cached by events-array identity in WeakMaps, so the grid, run bar,
 * and editor share one index build per events array instead of rebuilding
 * on every playback tick. Callers must treat events arrays (and the
 * returned index/stacks) as immutable once derived from — playback arrays
 * are created fresh per run and never mutated, and a new array identity
 * rebuilds. The caches key only on identity (never on playback history),
 * so seek purity is unchanged.
 */

export interface DayIndex {
  /** Snapshot days (event `time` values), ascending, de-duplicated. */
  days: number[];
  /** Day -> snapshot payload. A later snapshot for the same day wins. */
  byDay: Map<number, DaySnapshotPayload>;
}

export interface StackPoint {
  day: number;
  level: number;
}

export type StackSeriesPoint = StackPoint;

export type StacksOverTime = Map<string, StackPoint[]>;

/** Minimal block shape needed to resolve snapshot references. */
export interface SnapshotBlockRef {
  id: string;
  name?: string;
  config?: { name?: string };
}

export type SnapshotMachineState = "idle" | "working" | "failed" | "offline";

export interface SnapshotJobMarker {
  job: DaySnapshotJob;
  /** Owning block id, when the job location resolves to a known block. */
  blockId?: string;
  location: string;
}

export interface DayGridState {
  machineStates: Map<string, SnapshotMachineState>;
  resourcesByBlock: Map<string, DaySnapshotResource[]>;
  buffersByBlock: Map<string, DaySnapshotBuffer[]>;
  jobsByBlock: Map<string, DaySnapshotJob[]>;
  /** One marker per job in the snapshot, resolved or not. */
  markers: SnapshotJobMarker[];
}

export interface BlockDailyState {
  buffers: DaySnapshotBuffer[];
  /** Alias of {@link BlockDailyState.buffers} for readability at call sites. */
  bufferLevels: DaySnapshotBuffer[];
  resources: DaySnapshotResource[];
  resource?: DaySnapshotResource;
  status?: DaySnapshotStatus;
  currentJob: string | null;
  jobs: DaySnapshotJob[];
}

const dayIndexByEvents = new WeakMap<readonly SimulationEvent[], DayIndex>();

const stacksByIndex = new WeakMap<DayIndex, StacksOverTime>();

let dayIndexBuildCount = 0;

/**
 * Diagnostic count of actual day-index builds (cache misses) since module
 * load. Repeated derivations over the same events-array identity return
 * the cached index without incrementing this counter; a different array
 * identity rebuilds and increments it. Exported for memoization pin tests.
 */
export function getDayIndexBuildCount(): number {
  return dayIndexBuildCount;
}

export function buildDayIndex(
  events: readonly SimulationEvent[],
): DayIndex {
  const cached = dayIndexByEvents.get(events);
  if (cached) {
    return cached;
  }
  dayIndexBuildCount += 1;
  const byDay = new Map<number, DaySnapshotPayload>();
  for (const event of events) {
    if (event.type === "day_snapshot") {
      byDay.set(event.time, event.payload);
    }
  }
  const index: DayIndex = {
    days: [...byDay.keys()].sort((a, b) => a - b),
    byDay,
  };
  dayIndexByEvents.set(events, index);
  return index;
}

function asDayIndex(
  indexOrEvents: DayIndex | readonly SimulationEvent[],
): DayIndex {
  if (Array.isArray(indexOrEvents)) {
    return buildDayIndex(indexOrEvents);
  }
  return indexOrEvents as DayIndex;
}

/**
 * The snapshot day used for a requested day: the nearest snapshot day
 * less than or equal to `day`, or `undefined` when no snapshot exists
 * at or before it (e.g. streams without snapshots, or `day` before the
 * first snapshot).
 */
export function resolveSnapshotDay(
  indexOrEvents: DayIndex | readonly SimulationEvent[],
  day: number,
): number | undefined {
  if (!Number.isFinite(day)) {
    return undefined;
  }
  const { days } = asDayIndex(indexOrEvents);
  let low = 0;
  let high = days.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (days[middle] <= day) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low === 0 ? undefined : days[low - 1];
}

/**
 * Exact-day snapshot lookup with floor snapping: returns the payload of
 * the nearest snapshot day <= `day` (see {@link resolveSnapshotDay}), or
 * `undefined` when there is none. Pure: derived only from the given
 * index/events, never from playback history.
 */
export function getSnapshotAtDay(
  indexOrEvents: DayIndex | readonly SimulationEvent[],
  day: number,
): DaySnapshotPayload | undefined {
  const index = asDayIndex(indexOrEvents);
  const snapshotDay = resolveSnapshotDay(index, day);
  return snapshotDay === undefined ? undefined : index.byDay.get(snapshotDay);
}

export function stackKey(buffer: string, item: string): string {
  return `${buffer}|${item}`;
}

/**
 * Buffer levels over time, keyed by `${buffer}|${item}`. Points come from
 * `day_snapshot` buffers only — `stock_changed` deltas are never folded
 * in, so there is no double-counting and no forward-fill: a series has
 * exactly the snapshot days on which that buffer/item appears.
 * Streams without snapshots yield an empty map.
 */
export function getStacksOverTime(
  eventsOrIndex: readonly SimulationEvent[] | DayIndex,
): StacksOverTime {
  const index = asDayIndex(eventsOrIndex);
  const cached = stacksByIndex.get(index);
  if (cached) {
    return cached;
  }
  const series: StacksOverTime = new Map();
  for (const day of index.days) {
    const payload = index.byDay.get(day);
    if (!payload) {
      continue;
    }
    for (const buffer of payload.buffers) {
      const key = stackKey(buffer.buffer, buffer.item);
      const points = series.get(key);
      const point: StackPoint = { day, level: buffer.quantity };
      if (points) {
        points.push(point);
      } else {
        series.set(key, [point]);
      }
    }
  }
  // Allow bracket access (`series["b1|item"]`) alongside `series.get(...)`
  // without affecting Map equality/iteration (non-enumerable).
  for (const [key, points] of series) {
    Object.defineProperty(series, key, {
      value: points,
      enumerable: false,
      configurable: true,
    });
  }
  stacksByIndex.set(index, series);
  return series;
}

function blockLabel(block: SnapshotBlockRef): string | undefined {
  return block.name ?? block.config?.name;
}

/**
 * Resolve a snapshot reference (resource, buffer, or job location) to a
 * block id. Matches by exact block id, then exact block name, then by
 * compiled prefix: `"<block>/buffer"`, `"<block>/resource"`,
 * `"<block>/in"`, `"<block>/out"`, `"<block>/pending"` etc. resolve to
 * the owning block (longest matching label wins).
 */
export function resolveSnapshotBlockId(
  reference: string,
  blocks: readonly SnapshotBlockRef[],
): string | undefined {
  if (!reference) {
    return undefined;
  }
  const byId = blocks.find((block) => block.id === reference);
  if (byId) {
    return byId.id;
  }
  const byName = blocks.find((block) => blockLabel(block) === reference);
  if (byName) {
    return byName.id;
  }
  let best: { id: string; length: number } | undefined;
  for (const block of blocks) {
    for (const label of [block.id, blockLabel(block)]) {
      if (
        label &&
        reference.startsWith(`${label}/`) &&
        (!best || label.length > best.length)
      ) {
        best = { id: block.id, length: label.length };
      }
    }
  }
  return best?.id;
}

export function snapshotStatusToMachineState(
  status: DaySnapshotStatus,
): SnapshotMachineState {
  switch (status) {
    case "busy":
      return "working";
    case "down":
      return "failed";
    case "off_shift":
      return "offline";
    case "idle":
      return "idle";
  }
}

/**
 * Derive everything the grid needs from one day snapshot: machine state
 * per block (from resources), one job marker per job, and buffer levels
 * per block. Unresolvable references are kept out of the per-block maps
 * but jobs still appear in `markers` (with no `blockId`).
 */
export function deriveDayGridState(
  payload: DaySnapshotPayload | undefined | null,
  blocks: readonly SnapshotBlockRef[],
): DayGridState {
  const machineStates = new Map<string, SnapshotMachineState>();
  const resourcesByBlock = new Map<string, DaySnapshotResource[]>();
  const buffersByBlock = new Map<string, DaySnapshotBuffer[]>();
  const jobsByBlock = new Map<string, DaySnapshotJob[]>();
  const markers: SnapshotJobMarker[] = [];

  if (!payload) {
    return { machineStates, resourcesByBlock, buffersByBlock, jobsByBlock, markers };
  }

  const pushTo = <T,>(map: Map<string, T[]>, key: string, value: T) => {
    const existing = map.get(key);
    if (existing) {
      existing.push(value);
    } else {
      map.set(key, [value]);
    }
  };

  for (const resource of payload.resources) {
    const blockId = resolveSnapshotBlockId(resource.resource, blocks);
    if (!blockId) {
      continue;
    }
    pushTo(resourcesByBlock, blockId, resource);
    machineStates.set(blockId, snapshotStatusToMachineState(resource.status));
  }

  for (const buffer of payload.buffers) {
    const blockId = resolveSnapshotBlockId(buffer.buffer, blocks);
    if (!blockId) {
      continue;
    }
    pushTo(buffersByBlock, blockId, buffer);
  }

  for (const job of payload.jobs) {
    const blockId = resolveSnapshotBlockId(job.location, blocks);
    markers.push({ job, blockId, location: job.location });
    if (blockId) {
      pushTo(jobsByBlock, blockId, job);
    }
  }

  return { machineStates, resourcesByBlock, buffersByBlock, jobsByBlock, markers };
}

export const deriveSnapshotGridState = deriveDayGridState;

/** Daily state for a single block within one snapshot (inspector use). */
export function deriveDailyStateForBlock(
  payload: DaySnapshotPayload | undefined | null,
  block: SnapshotBlockRef,
): BlockDailyState {
  const empty: BlockDailyState = {
    buffers: [],
    bufferLevels: [],
    resources: [],
    currentJob: null,
    jobs: [],
  };
  if (!payload || !block) {
    return empty;
  }
  const buffers = payload.buffers.filter(
    (buffer) => resolveSnapshotBlockId(buffer.buffer, [block]) === block.id,
  );
  const resources = payload.resources.filter(
    (resource) => resolveSnapshotBlockId(resource.resource, [block]) === block.id,
  );
  const jobs = payload.jobs.filter(
    (job) => resolveSnapshotBlockId(job.location, [block]) === block.id,
  );
  const resource = resources[0];
  return {
    buffers,
    bufferLevels: buffers,
    resources,
    resource,
    status: resource?.status,
    currentJob: resource?.current_job ?? null,
    jobs,
  };
}

export const deriveBlockDailyState = deriveDailyStateForBlock;
export const getBlockDailyState = deriveDailyStateForBlock;
export const getDailyStateForBlock = deriveDailyStateForBlock;
