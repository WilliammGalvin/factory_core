type EventEnvelope<T extends string, P> = {
  seq: number;
  time: number;
  type: T;
  payload: P;
};

export type SimulationEvent =
  | EventEnvelope<
      "order_released",
      { order: string; product: string; quantity: number }
    >
  | EventEnvelope<
      "order_completed",
      { order: string; quantity: number; late: boolean }
    >
  | EventEnvelope<"order_cancelled", { order: string }>
  | EventEnvelope<
      "job_created",
      { job: string; order: string; quantity: number }
    >
  | EventEnvelope<"job_moved", { job: string; from: string; to: string }>
  | EventEnvelope<
      "step_started",
      { job: string; step: string; resource: string }
    >
  | EventEnvelope<
      "step_finished",
      {
        job: string;
        step: string;
        resource: string;
        good: number;
        scrap: number;
      }
    >
  | EventEnvelope<
      "step_interrupted",
      { id: string; step: string; resource: string }
    >
  | EventEnvelope<"resource_failed", { resource: string }>
  | EventEnvelope<"resource_repaired", { resource: string }>
  | EventEnvelope<"resource_shift", { resource: string; on_shift: boolean }>
  | EventEnvelope<
      "stock_changed",
      { buffer: string; item: string; delta: number; level: number }
    >
  | EventEnvelope<
      "stock_out",
      { buffer: string; item: string; shortfall: number }
    >;

const EVENT_PAYLOAD_KEYS = {
  order_released: ["order", "product", "quantity"],
  order_completed: ["order", "quantity", "late"],
  order_cancelled: ["order"],
  job_created: ["job", "order", "quantity"],
  job_moved: ["job", "from", "to"],
  step_started: ["job", "step", "resource"],
  step_finished: ["job", "step", "resource", "good", "scrap"],
  step_interrupted: ["id", "step", "resource"],
  resource_failed: ["resource"],
  resource_repaired: ["resource"],
  resource_shift: ["resource", "on_shift"],
  stock_changed: ["buffer", "item", "delta", "level"],
  stock_out: ["buffer", "item", "shortfall"],
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isValidPayload(type: string, value: unknown): boolean {
  if (
    !isRecord(value) ||
    !Object.prototype.hasOwnProperty.call(EVENT_PAYLOAD_KEYS, type)
  ) {
    return false;
  }

  const keys = EVENT_PAYLOAD_KEYS[type as keyof typeof EVENT_PAYLOAD_KEYS];
  if (!hasExactKeys(value, keys)) {
    return false;
  }

  return keys.every((key) => {
    const field = value[key];
    if (key === "late" || key === "on_shift") {
      return typeof field === "boolean";
    }
    if (
      key === "quantity" ||
      key === "good" ||
      key === "scrap" ||
      key === "delta" ||
      key === "level" ||
      key === "shortfall"
    ) {
      return isInteger(field);
    }
    return isString(field);
  });
}

export function isSimulationEvent(value: unknown): value is SimulationEvent {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["seq", "time", "type", "payload"]) &&
    isInteger(value.seq) &&
    value.seq >= 0 &&
    isInteger(value.time) &&
    typeof value.type === "string" &&
    isValidPayload(value.type, value.payload)
  );
}

export function parseSimulationEventStream(output: string): SimulationEvent[] {
  const events: SimulationEvent[] = [];
  let previousSequence = -1;

  for (const [index, line] of output.split(/\r?\n/).entries()) {
    if (line.trim() === "") {
      continue;
    }

    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error(
        `Simulator CLI emitted invalid NDJSON on line ${index + 1}.`,
      );
    }

    if (!isSimulationEvent(value)) {
      throw new Error(
        `Simulator CLI emitted an invalid event on line ${index + 1}.`,
      );
    }
    if (value.seq <= previousSequence) {
      throw new Error(
        `Simulator CLI event sequence is not increasing on line ${index + 1}.`,
      );
    }

    previousSequence = value.seq;
    events.push(value);
  }

  return events;
}
