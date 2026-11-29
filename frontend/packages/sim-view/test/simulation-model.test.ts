import { describe, expect, it } from "vitest";
import { createGrid, pointToPosition, positionToPoint } from "../src/grid";
import {
  connectBlocks,
  createSimulationModel,
  placeBlock,
} from "../src/simulation-model";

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
      { id: "block-1", column: 4, row: 7 },
    ]);
    expect(placeBlock(placed, "block-2", { column: 4, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-1", { column: 5, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-3", { column: -1, row: 7 })).toBe(placed);
    expect(placeBlock(placed, "block-4", { column: 128, row: 7 })).toBe(placed);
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
});
