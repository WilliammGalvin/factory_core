import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  createPlaybackState,
  deriveResults,
  type SimulationEvent,
  type SimulationSchedule,
} from "@orbit/sim-view";
import { ResultsBoard } from "../src/simulation/orders-board";
import { ResultsStrip } from "../src/simulation/results-strip";
import { SimulationRunBar } from "../src/simulation/simulation-run-bar";

let nextSeq = 0;

function event(
  time: number,
  type: SimulationEvent["type"],
  payload: unknown,
): SimulationEvent {
  return {
    seq: nextSeq++,
    time,
    type,
    payload,
  } as unknown as SimulationEvent;
}

const schedule: SimulationSchedule = {
  horizonDays: 20,
  warmupDays: 0,
  orders: [
    { id: "order-a", item: "widget", quantity: 5, releaseDay: 0, dueDay: 3 },
    { id: "order-b", item: "widget", quantity: 2, releaseDay: 1, dueDay: 2 },
    { id: "order-c", item: "gadget", quantity: 1, releaseDay: 15, dueDay: 18 },
  ],
  calendars: [],
};

const events: SimulationEvent[] = [
  event(0, "order_released", {
    order: "order-a",
    product: "widget",
    quantity: 5,
  }),
  event(1, "order_released", {
    order: "order-b",
    product: "widget",
    quantity: 2,
  }),
  event(2, "job_created", {
    job: "push-job-1",
    order: "push-widget",
    quantity: 4,
  }),
  event(3, "step_finished", {
    job: "job-a",
    step: "step-1",
    resource: "Cutter",
    good: 8,
    scrap: 2,
  }),
  event(4, "stock_out", { buffer: "Cutter/in", item: "widget", shortfall: 3 }),
  event(5, "order_completed", {
    order: "order-a",
    quantity: 5,
    late: false,
  }),
  event(6, "order_completed", {
    order: "order-b",
    quantity: 2,
    late: true,
  }),
  event(10, "day_snapshot", {
    buffers: [],
    resources: [
      { resource: "Cutter", status: "busy", current_job: "job-a" },
    ],
    jobs: [
      {
        job: "job-a",
        order: "order-a",
        next_step: "step-1",
        location: "Cutter",
        quantity: 2,
      },
      {
        job: "job-b",
        order: "order-b",
        next_step: "step-1",
        location: "Cutter",
        quantity: 1,
      },
    ],
  }),
];

const results = deriveResults(events, schedule);

describe("ResultsStrip", () => {
  it("renders scoped headline tiles with the current-day WIP", () => {
    const html = renderToStaticMarkup(
      <ResultsStrip results={results} currentTime={10} />,
    );
    expect(html).toContain("Orders");
    expect(html).toContain("2 done · 1 late");
    expect(html).toContain("8 good units");
    expect(html).toContain("20.0%");
    expect(html).toContain("Stock-outs");
    expect(html).toContain("run total");
    expect(html).toContain("WIP");
    expect(html).toContain("today (day-end snapshot)");
    // Day-10 snapshot carries two jobs.
    expect(html).toContain(">2</span>");
  });

  it("shows an em dash instead of fabricated WIP for demo streams", () => {
    const demo = deriveResults(events.filter((item) => item.type !== "day_snapshot"));
    const html = renderToStaticMarkup(
      <ResultsStrip results={demo} currentTime={10} />,
    );
    expect(html).toContain("—");
    expect(html).toContain("No day snapshots in this run");
  });

  it("labels the warmup window when one is applied", () => {
    const warmed = deriveResults(events, schedule, { warmupDays: 10 });
    const html = renderToStaticMarkup(
      <ResultsStrip results={warmed} currentTime={10} />,
    );
    expect(html).toContain("Run totals exclude 10 warmup days.");
  });
});

describe("ResultsBoard", () => {
  it("renders the orders board, late badge, and degraded snapshot tables", () => {
    const html = renderToStaticMarkup(<ResultsBoard results={results} />);
    expect(html).toContain("Orders");
    expect(html).toContain("order-a");
    expect(html).toContain("order-b");
    expect(html).toContain("order-c");
    expect(html).toContain("Pending");
    expect(html).toContain("Completed late");
    expect(html).toContain("Late");
    expect(html).toContain("Fulfilled");
    expect(html).toContain("Push production");
    expect(html).toContain("4 × widget");
    expect(html).toContain("Scrap and yield");
    expect(html).toContain("Resource utilization");
    expect(html).toContain("day-end snapshot sampling");
    expect(html).toContain("Cutter");
    expect(html).toContain("Stock-outs");
    expect(html).toContain("Cutter/in · widget");
  });

  it("renders honest empty states for demo streams", () => {
    const demo = deriveResults(events.filter((item) => item.type !== "day_snapshot"));
    const html = renderToStaticMarkup(<ResultsBoard results={demo} />);
    expect(html).toContain("No day snapshots in this run");
    // Event-derived stock-outs still render without snapshots.
    expect(html).toContain("Cutter/in · widget");
  });
});

describe("SimulationRunBar results surface", () => {
  it("offers a Results dialog button when results are available", () => {
    const html = renderToStaticMarkup(
      <SimulationRunBar
        playback={createPlaybackState(events)}
        source="simulator"
        results={results}
        onPlaybackToggle={() => {}}
        onPlaybackSeek={() => {}}
        onPlaybackRestart={() => {}}
        onPlaybackSpeedChange={() => {}}
      />,
    );
    expect(html).toContain("Results");
    expect(html).toContain("aria-haspopup=\"dialog\"");
    // Dialogs stay closed until the user opens them.
    expect(html).not.toContain("Run results");
  });

  it("disables the Results button without results (demo-unavailable state)", () => {
    const html = renderToStaticMarkup(
      <SimulationRunBar
        playback={createPlaybackState(events)}
        results={null}
        onPlaybackToggle={() => {}}
        onPlaybackSeek={() => {}}
        onPlaybackRestart={() => {}}
        onPlaybackSpeedChange={() => {}}
      />,
    );
    expect(html).toContain("disabled");
  });
});
