import { describe, expect, it } from "vitest";
import { createGrid, pointToPosition, positionToPoint } from "../src/grid";
import {
  connectBlocks,
  createSimulationModel,
  deleteBlock,
  deleteWire,
  moveBlock,
  placeBlock,
  restoreBlock,
  reverseWire,
  updateBlockConfig,
} from "../src/simulation-model";
import { createSchematic } from "../src/schematic";

describe("grid positions", () => {
  it("converts between cells and their centered grid points", () => {
    const grid = createGrid();
    const position = { column: 52, row: 42 };

    expect(pointToPosition(positionToPoint(position, grid), grid)).toEqual(
      position,
    );
  });

  it("rejects points outside the grid", () => {
    expect(pointToPosition({ x: -2049, y: 0 }, createGrid())).toBeUndefined();
  });
});

describe("simulation model", () => {
  it("places blocks in empty cells only", () => {
    const empty = createSimulationModel();
    const placed = placeBlock(empty, "block-1", { column: 4, row: 7 });

    expect(placed.blocks).toEqual([
      {
        id: "block-1",
        column: 4,
        row: 7,
        config: {
          name: "Block 1",
          capacityPerMinute: 60,
          enabled: true,
        },
      },
    ]);
    expect(placeBlock(placed, "block-2", { column: 4, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-1", { column: 5, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-3", { column: -1, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-4", { column: 128, row: 7 })).toBe(placed);
  });

  it("updates block configuration without mutating the model", () => {
    const model = placeBlock(createSimulationModel(), "block-1", {
      column: 4,
      row: 7,
    });
    const updated = updateBlockConfig(model, "block-1", {
      name: "Assembler",
      capacityPerMinute: 95,
      enabled: false,
    });
    expect(updated.blocks[0].config).toEqual({
      name: "Assembler",
      capacityPerMinute: 95,
      enabled: false,
    });
    expect(model.blocks[0].config.name).toBe("Block 1");
    expect(
      updateBlockConfig(updated, "block-1", { capacityPerMinute: -1 }),
    ).toBe(updated);
    expect(updateBlockConfig(updated, "missing", { enabled: false })).toBe(
      updated,
    );
  });

  it("moves a block to an unoccupied cell without breaking its connections", () => {
    const withBlocks = placeBlock(
      placeBlock(createSimulationModel(), "block-1", {
        column: 4,
        row: 7,
      }),
      "block-2",
      { column: 5, row: 7 },
    );
    const connected = connectBlocks(withBlocks, "wire-1", "block-1", "block-2");
    const moved = moveBlock(connected, "block-1", { column: 8, row: 9 });

    expect(moved.blocks[0]).toMatchObject({
      id: "block-1",
      column: 8,
      row: 9,
    });
    expect(moved.wires).toEqual(connected.wires);
    expect(moveBlock(moved, "block-1", { column: 5, row: 7 })).toBe(moved);
    expect(moveBlock(moved, "block-1", { column: 128, row: 7 })).toBe(moved);
    expect(moveBlock(moved, "missing", { column: 2, row: 2 })).toBe(moved);
  });

  it("deletes a block and its connected wires", () => {
    const withBlocks = placeBlock(
      placeBlock(
        placeBlock(createSimulationModel(), "block-1", {
          column: 4,
          row: 7,
        }),
        "block-2",
        { column: 5, row: 7 },
      ),
      "block-3",
      { column: 6, row: 7 },
    );
    const connected = connectBlocks(
      connectBlocks(withBlocks, "wire-1", "block-1", "block-2"),
      "wire-2",
      "block-2",
      "block-3",
    );
    const deleted = deleteBlock(connected, "block-2");

    expect(deleted.blocks.map((block) => block.id)).toEqual([
      "block-1",
      "block-3",
    ]);
    expect(deleted.wires).toEqual([]);
    expect(deleteBlock(deleted, "missing")).toBe(deleted);
  });

  it("restores a deleted block and its connections", () => {
    const withBlocks = placeBlock(
      placeBlock(
        placeBlock(createSimulationModel(), "block-1", {
          column: 4,
          row: 7,
        }),
        "block-2",
        { column: 5, row: 7 },
      ),
      "block-3",
      { column: 6, row: 7 },
    );
    const connected = connectBlocks(
      connectBlocks(withBlocks, "wire-1", "block-1", "block-2"),
      "wire-2",
      "block-2",
      "block-3",
    );
    const deleted = deleteBlock(connected, "block-2");
    const block = connected.blocks[1];
    const connectedWires = connected.wires.filter(
      (wire) => wire.from === block.id || wire.to === block.id,
    );
    const restored = restoreBlock(deleted, block, connectedWires, 1);

    expect(restored).toEqual(connected);
    expect(restoreBlock(restored, block, connectedWires, 1)).toBe(restored);
    expect(
      restoreBlock(
        deleted,
        block,
        [{ id: "wire-3", from: "block-1", to: "missing" }],
      ),
    ).toBe(deleted);
  });

  it("connects distinct blocks once, regardless of direction", () => {
    const withBlocks = placeBlock(
      placeBlock(createSimulationModel(), "block-1", {
        column: 4,
        row: 7,
      }),
      "block-2",
      { column: 5, row: 7 },
    );
    const connected = connectBlocks(withBlocks, "wire-1", "block-1", "block-2");

    expect(connected.wires).toEqual([
      { id: "wire-1", from: "block-1", to: "block-2" },
    ]);
    expect(
      connectBlocks(connected, "wire-2", "block-2", "block-1"),
    ).toBe(connected);
    expect(connectBlocks(withBlocks, "wire-1", "block-1", "block-1")).toBe(
      withBlocks,
    );
    expect(connectBlocks(withBlocks, "wire-1", "block-1", "missing")).toBe(
      withBlocks,
    );
  });

  it("reverses a connection direction without mutating the model", () => {
    const withBlocks = placeBlock(
      placeBlock(createSimulationModel(), "block-1", {
        column: 4,
        row: 7,
      }),
      "block-2",
      { column: 5, row: 7 },
    );
    const connected = connectBlocks(withBlocks, "wire-1", "block-1", "block-2");
    const reversed = reverseWire(connected, "wire-1");

    expect(reversed.wires).toEqual([
      { id: "wire-1", from: "block-2", to: "block-1" },
    ]);
    expect(connected.wires).toEqual([
      { id: "wire-1", from: "block-1", to: "block-2" },
    ]);
    expect(reverseWire(reversed, "missing")).toBe(reversed);
  });

  it("serializes the current grid as a versioned backend schematic", () => {
    const withBlocks = placeBlock(
      placeBlock(createSimulationModel(), "block-1", {
        column: 4,
        row: 7,
      }),
      "block-2",
      { column: 5, row: 7 },
    );
    const configured = updateBlockConfig(withBlocks, "block-1", {
      name: "Assembler",
      capacityPerMinute: 90,
      enabled: false,
    });
    const model = connectBlocks(configured, "wire-1", "block-2", "block-1");

    expect(createSchematic(model)).toEqual({
      schemaVersion: "1.0",
      grid: {
        columns: 128,
        rows: 128,
        coordinateSystem: "zero-based",
      },
      blocks: [
        {
          id: "block-1",
          name: "Assembler",
          position: { column: 4, row: 7 },
          config: { capacityPerMinute: 90, enabled: false },
        },
        {
          id: "block-2",
          name: "Block 2",
          position: { column: 5, row: 7 },
          config: { capacityPerMinute: 60, enabled: true },
        },
      ],
      connections: [{ id: "wire-1", from: "block-2", to: "block-1" }],
    });
  });

  it("deletes a connection without changing blocks or the original model", () => {
    const withBlocks = placeBlock(
      placeBlock(createSimulationModel(), "block-1", {
        column: 4,
        row: 7,
      }),
      "block-2",
      { column: 5, row: 7 },
    );
    const connected = connectBlocks(withBlocks, "wire-1", "block-1", "block-2");
    const deleted = deleteWire(connected, "wire-1");

    expect(deleted).toEqual({ ...connected, wires: [] });
    expect(connected.wires).toHaveLength(1);
    expect(deleteWire(deleted, "missing")).toBe(deleted);
  });
});
