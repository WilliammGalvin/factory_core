import { describe, expect, it } from "vitest";
import {
  isSimulationEvent,
  parseSimulationEventStream,
} from "../src/run-events";

describe("simulation event contract", () => {
  it("accepts a complete event record", () => {
    expect(
      isSimulationEvent({
        seq: 4,
        time: 12,
        type: "step_finished",
        payload: {
          job: "job-1",
          step: "step-1",
          resource: "machine-1",
          good: 9,
          scrap: 1,
        },
      }),
    ).toBe(true);
  });

  it("rejects malformed, unsafe, and unknown event records", () => {
    const invalidEvents = [
      {
        seq: Number.MAX_SAFE_INTEGER + 1,
        time: 0,
        type: "order_cancelled",
        payload: { order: "order-1" },
      },
      {
        seq: 0,
        time: 0,
        type: "order_cancelled",
        payload: { order: "order-1", extra: true },
      },
      {
        seq: 0,
        time: 0,
        type: "not_an_event",
        payload: {},
      },
      {
        seq: 0,
        time: 0,
        type: "toString",
        payload: {},
      },
      {
        seq: 0,
        time: 0,
        type: "resource_shift",
        payload: { resource: "machine-1", on_shift: "yes" },
      },
    ];

    for (const event of invalidEvents) {
      expect(isSimulationEvent(event)).toBe(false);
    }
  });

  it("parses every ordered NDJSON record and tolerates blank lines", () => {
    const stream = [
      JSON.stringify({
        seq: 0,
        time: 0,
        type: "order_released",
        payload: { order: "order-1", product: "item-1", quantity: 3 },
      }),
      "",
      JSON.stringify({
        seq: 1,
        time: 2,
        type: "order_completed",
        payload: { order: "order-1", quantity: 3, late: false },
      }),
    ].join("\n");

    expect(parseSimulationEventStream(stream)).toHaveLength(2);
    expect(parseSimulationEventStream("")).toEqual([]);
  });

  it("rejects invalid records and non-increasing sequence numbers", () => {
    expect(() => parseSimulationEventStream('{"seq":')).toThrow(
      "invalid NDJSON on line 1",
    );

    const event = {
      seq: 1,
      time: 0,
      type: "order_cancelled",
      payload: { order: "order-1" },
    };
    expect(() =>
      parseSimulationEventStream(`${JSON.stringify(event)}\n${JSON.stringify(event)}`),
    ).toThrow("sequence is not increasing on line 2");
  });
});
