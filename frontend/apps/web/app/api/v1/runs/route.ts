import { spawn } from "node:child_process";
import { NextResponse } from "next/server";
import type { Schematic } from "@orbit/sim-view";

export const runtime = "nodejs";

const MAX_OUTPUT_BYTES = 1_000_000;
const RUN_TIMEOUT_MS = 120_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: string[],
): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isSchematic(value: unknown): value is Schematic {
  if (!isRecord(value) || !hasOnlyKeys(value, [
    "schemaVersion",
    "grid",
    "blocks",
    "connections",
  ])) {
    return false;
  }

  const { grid, blocks, connections } = value;
  if (
    value.schemaVersion !== "1.0" ||
    !isRecord(grid) ||
    !hasOnlyKeys(grid, ["columns", "rows", "coordinateSystem"]) ||
    grid.columns !== 128 ||
    grid.rows !== 128 ||
    grid.coordinateSystem !== "zero-based" ||
    !Array.isArray(blocks) ||
    !Array.isArray(connections)
  ) {
    return false;
  }

  const blockIds = new Set<string>();
  const occupiedCells = new Set<string>();
  for (const block of blocks) {
    if (
      !isRecord(block) ||
      !hasOnlyKeys(block, ["id", "name", "position", "config"]) ||
      typeof block.id !== "string" ||
      block.id.length === 0 ||
      blockIds.has(block.id) ||
      typeof block.name !== "string" ||
      block.name.length === 0 ||
      !isRecord(block.position) ||
      !hasOnlyKeys(block.position, ["column", "row"]) ||
      typeof block.position.column !== "number" ||
      typeof block.position.row !== "number" ||
      !Number.isInteger(block.position.column) ||
      !Number.isInteger(block.position.row) ||
      block.position.column < 0 ||
      block.position.column > 127 ||
      block.position.row < 0 ||
      block.position.row > 127 ||
      !isRecord(block.config) ||
      !hasOnlyKeys(block.config, ["capacityPerMinute", "enabled"]) ||
      typeof block.config.capacityPerMinute !== "number" ||
      !Number.isFinite(block.config.capacityPerMinute) ||
      block.config.capacityPerMinute < 0 ||
      typeof block.config.enabled !== "boolean"
    ) {
      return false;
    }

    const cell = `${block.position.column},${block.position.row}`;
    if (occupiedCells.has(cell)) {
      return false;
    }
    blockIds.add(block.id);
    occupiedCells.add(cell);
  }

  const connectionIds = new Set<string>();
  const connectedPairs = new Set<string>();
  for (const connection of connections) {
    if (
      !isRecord(connection) ||
      !hasOnlyKeys(connection, ["id", "from", "to"]) ||
      typeof connection.id !== "string" ||
      connection.id.length === 0 ||
      connectionIds.has(connection.id) ||
      typeof connection.from !== "string" ||
      typeof connection.to !== "string" ||
      !blockIds.has(connection.from) ||
      !blockIds.has(connection.to) ||
      connection.from === connection.to
    ) {
      return false;
    }

    const pair = JSON.stringify([connection.from, connection.to].sort());
    if (connectedPairs.has(pair)) {
      return false;
    }
    connectionIds.add(connection.id);
    connectedPairs.add(pair);
  }

  return true;
}

function executeSimulator(
  executable: string,
  schematic: Schematic,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      executable,
      ["--layout-json", JSON.stringify(schematic)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    let errorOutput = "";
    let outputBytes = 0;
    let settled = false;

    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      fail(new Error("Simulator CLI exceeded the 120 second run limit."));
    }, RUN_TIMEOUT_MS);

    function fail(error: Error) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(error);
    }

    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) {
        child.kill("SIGTERM");
        fail(new Error("Simulator CLI output exceeded the 1 MB limit."));
        return;
      }
      output += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      errorOutput += chunk.toString("utf8");
    });

    child.once("error", (error) => {
      fail(new Error(`Unable to launch simulator CLI: ${error.message}`));
    });

    child.once("close", (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);

      if (code === 0) {
        resolve(output);
      } else {
        const detail = errorOutput.trim();
        reject(
          new Error(
            detail ||
              `Simulator CLI exited with ${signal ? `signal ${signal}` : `code ${code}`}.`,
          ),
        );
      }
    });
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, {
        status: 400,
      });
    }
    console.error("Failed to read simulator run request.", error);
    return NextResponse.json({ error: "Unable to read request body." }, {
      status: 500,
    });
  }

  if (
    !isRecord(body) ||
    !hasOnlyKeys(body, ["schematic"]) ||
    !isSchematic(body.schematic)
  ) {
    return NextResponse.json(
      { error: "Request does not match the schematic OpenAPI contract." },
      { status: 400 },
    );
  }

  const executable = process.env.FACTORY_SIMULATOR_CLI;
  if (!executable) {
    return NextResponse.json(
      { error: "FACTORY_SIMULATOR_CLI is not configured on the server." },
      { status: 503 },
    );
  }

  try {
    const output = await executeSimulator(executable, body.schematic);
    return NextResponse.json({ status: "completed", output });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Simulator CLI failed.";
    console.error("Simulator CLI run failed.", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
