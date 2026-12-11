import { describe, expect, it } from "vitest";
import {
  buildDayIndex,
  deriveDailyStateForBlock,
  deriveDayGridState,
  getSnapshotAtDay,
  getStacksOverTime,
  resolveSnapshotBlockId,
  resolveSnapshotDay,
} from "../src/daily-state";
import type {
  DaySnapshotPayload,
  SimulationEvent,
} from "../src/run-events";

function snapshotEvent(
  seq: number,
  day: number,
  payload: DaySnapshotPayload,
): SimulationEvent {
  return { seq, time: day, type: "day_snapshot", payload };
}

function snapshot(
  overrides: Partial<DaySnapshotPayload> = {},
): DaySnapshotPayload {
  return { buffers: [], resources: [], jobs: [], ...overrides };
}

const day1 = snapshot({
  buffers: [{ buffer: "b1", item: "plate", quantity: 3 }],
  resources: [{ resource: "r1", status: "busy", current_job: "job-1" }],
  jobs: [
    {
      job: "job-1",
      order: "o1",
      next_step: "s1",
      location: "b1",
      quantity: 1,
    },
  ],
});
const day5 = snapshot({
  buffers: [{ buffer: "b1", item: "plate", quantity: 10 }],
});
const day10 = snapshot({
  buffers: [{ buffer: "b1", item: "plate", quantity: 4 }],
  resources: [{ resource: "r1", status: "idle", current_job: null }],
});

const events: SimulationEvent[] = [
  snapshotEvent(0, 1, day1),
  snapshotEvent(1, 5, day5),
  snapshotEvent(2, 10, day10),
];

describe("buildDayIndex", () => {
  it("indexes snapshot days in ascending order", () => {
    const index = buildDayIndex(events);
    expect(index.days).toEqual([1, 5, 10]);
    expect(index.byDay.get(5)).toBe(day5);
    expect(index.byDay.get(1)).toBe(day1);
  });

  it("is empty for streams without snapshots (demo)", () => {
    const demo: SimulationEvent[] = [
      {
        seq: 0,
        time: 0,
        type: "order_released",
        payload: { order: "o1", product: "widget", quantity: 1 },
      },
      {
        seq: 1,
        time: 1,
        type: "stock_changed",
        payload: { buffer: "b1", item: "plate", delta: 2, level: 2 },
      },
    ];
    const index = buildDayIndex(demo);
    expect(index.days).toEqual([]);
    expect(index.byDay.size).toBe(0);
    expect(getStacksOverTime(demo).size).toBe(0);
    expect(getSnapshotAtDay(index, 3)).toBeUndefined();
  });
});

describe("getSnapshotAtDay", () => {
  it("returns the exact-day snapshot", () => {
    const index = buildDayIndex(events);
    expect(getSnapshotAtDay(index, 5)).toBe(day5);
    expect(getSnapshotAtDay(events, 10)).toBe(day10);
  });

  it("snaps down to the nearest snapshot day at or before the request", () => {
    const index = buildDayIndex(events);
    expect(resolveSnapshotDay(index, 7)).toBe(5);
    expect(getSnapshotAtDay(index, 7)).toBe(day5);
    expect(getSnapshotAtDay(index, 99)).toBe(day10);
    expect(getSnapshotAtDay(index, 0)).toBeUndefined();
    expect(resolveSnapshotDay(index, 0)).toBeUndefined();
  });

  it("is pure: seeking 10 -> 5 equals the direct day-5 snapshot", () => {
    const index = buildDayIndex(events);
    // Simulate a seek back from day 10 to day 5, then look up again:
    // derivation depends only on the index and requested day.
    const at10 = getSnapshotAtDay(index, 10);
    const backAt5 = getSnapshotAtDay(index, 5);
    const direct5 = getSnapshotAtDay(buildDayIndex(events), 5);
    expect(at10).toBe(day10);
    expect(backAt5).toBe(day5);
    expect(backAt5).toEqual(direct5);
  });
});

describe("getStacksOverTime", () => {
  it("uses snapshot levels only, ignoring intra-day stock_changed deltas", () => {
    const stream: SimulationEvent[] = [
      snapshotEvent(0, 1, day1),
      {
        seq: 1,
        time: 1,
        type: "stock_changed",
        payload: { buffer: "b1", item: "plate", delta: 100, level: 103 },
      },
      {
        seq: 2,
        time: 3,
        type: "stock_changed",
        payload: { buffer: "b1", item: "plate", delta: -50, level: 53 },
      },
      snapshotEvent(3, 5, day5),
      snapshotEvent(4, 10, day10),
    ];
    const series = getStacksOverTime(stream);
    expect([...series.keys()]).toEqual(["b1|plate"]);
    // No double-count from stock_changed, and no forward-filled days:
    // only the snapshot days 1, 5, 10 are present.
    expect(series.get("b1|plate")).toEqual([
      { day: 1, level: 3 },
      { day: 5, level: 10 },
      { day: 10, level: 4 },
    ]);
    expect(series.get("b1|plate")).toEqual(series.get("b1|plate"));
  });

  it("separates series per buffer|item pair", () => {
    const payload = snapshot({
      buffers: [
        { buffer: "b1", item: "plate", quantity: 1 },
        { buffer: "b1", item: "bolt", quantity: 2 },
        { buffer: "b2", item: "plate", quantity: 3 },
      ],
    });
    const series = getStacksOverTime([snapshotEvent(0, 2, payload)]);
    expect(series.get("b1|plate")).toEqual([{ day: 2, level: 1 }]);
    expect(series.get("b1|bolt")).toEqual([{ day: 2, level: 2 }]);
    expect(series.get("b2|plate")).toEqual([{ day: 2, level: 3 }]);
  });
});

describe("snapshot grid derivation", () => {
  const blocks = [
    { id: "b1", config: { name: "First" } },
    { id: "b2", config: { name: "Second" } },
    { id: "machine", config: { name: "Cutter" } },
  ];

  it("derives both job markers for jobs at different locations", () => {
    const payload = snapshot({
      resources: [
        { resource: "machine/resource", status: "busy", current_job: "job-1" },
        { resource: "b2", status: "down", current_job: null },
        { resource: "First", status: "off_shift", current_job: null },
      ],
      buffers: [
        { buffer: "b1/buffer", item: "plate", quantity: 7 },
        { buffer: "b2/buffer", item: "plate", quantity: 0 },
      ],
      jobs: [
        {
          job: "job-1",
          order: "o1",
          next_step: "s1",
          location: "b1/buffer",
          quantity: 1,
        },
        {
          job: "job-2",
          order: "",
          next_step: "",
          location: "b2",
          quantity: 2,
        },
      ],
    });
    const derived = deriveDayGridState(payload, blocks);
    expect(derived.markers).toHaveLength(2);
    expect(derived.markers.map((marker) => marker.blockId)).toEqual([
      "b1",
      "b2",
    ]);
    expect(derived.jobsByBlock.get("b1")?.map((job) => job.job)).toEqual([
      "job-1",
    ]);
    expect(derived.jobsByBlock.get("b2")?.map((job) => job.job)).toEqual([
      "job-2",
    ]);
    // Resource status mapping: busy->working, down->failed, off_shift->offline.
    expect(derived.machineStates.get("machine")).toBe("working");
    expect(derived.machineStates.get("b2")).toBe("failed");
    expect(derived.machineStates.get("b1")).toBe("offline");
    expect(derived.buffersByBlock.get("b1")).toEqual([
      { buffer: "b1/buffer", item: "plate", quantity: 7 },
    ]);
  });

  it("keeps multiple jobs at one block grouped with a shared block entry", () => {
    const payload = snapshot({
      jobs: [
        { job: "j1", order: "", next_step: "", location: "b1/buffer", quantity: 1 },
        { job: "j2", order: "", next_step: "", location: "b1/pending", quantity: 1 },
      ],
    });
    const derived = deriveDayGridState(payload, blocks);
    expect(derived.markers).toHaveLength(2);
    expect(derived.jobsByBlock.get("b1")).toHaveLength(2);
  });

  it("resolves compiled buffer/resource ids by prefix to the owning block", () => {
    expect(resolveSnapshotBlockId("b1/buffer", blocks)).toBe("b1");
    expect(resolveSnapshotBlockId("b1/in", blocks)).toBe("b1");
    expect(resolveSnapshotBlockId("machine/resource", blocks)).toBe("machine");
    expect(resolveSnapshotBlockId("Cutter", blocks)).toBe("machine");
    expect(resolveSnapshotBlockId("unknown/buffer", blocks)).toBeUndefined();
  });

  it("derives per-block daily state for the inspector", () => {
    const payload = snapshot({
      buffers: [{ buffer: "b1/buffer", item: "plate", quantity: 9 }],
      resources: [
        { resource: "b1/resource", status: "busy", current_job: "job-9" },
      ],
      jobs: [
        { job: "job-9", order: "o9", next_step: "s9", location: "b1/buffer", quantity: 1 },
      ],
    });
    const state = deriveDailyStateForBlock(payload, blocks[0]);
    expect(state.buffers).toEqual([
      { buffer: "b1/buffer", item: "plate", quantity: 9 },
    ]);
    expect(state.status).toBe("busy");
    expect(state.currentJob).toBe("job-9");
    expect(state.jobs.map((job) => job.job)).toEqual(["job-9"]);

    const other = deriveDailyStateForBlock(payload, blocks[1]);
    expect(other.buffers).toEqual([]);
    expect(other.currentJob).toBeNull();
    expect(other.resource).toBeUndefined();
  });

  it("returns empty derivation for an absent snapshot", () => {
    const derived = deriveDayGridState(undefined, blocks);
    expect(derived.markers).toEqual([]);
    expect(derived.machineStates.size).toBe(0);
  });
});
