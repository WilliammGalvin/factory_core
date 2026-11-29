const CELL_SIZE = 32;
const CELLS_PER_AXIS = 128;

export interface GridLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Grid {
  cellSize: number;
  extent: number;
  lines: GridLine[];
}

export function createGrid(): Grid {
  const extent = CELL_SIZE * CELLS_PER_AXIS;
  const half = extent / 2;
  const lines: GridLine[] = [];

  for (let i = 0; i <= CELLS_PER_AXIS; i++) {
    const offset = -half + i * CELL_SIZE;
    lines.push({ x1: offset, y1: -half, x2: offset, y2: half });
    lines.push({ x1: -half, y1: offset, x2: half, y2: offset });
  }

  return { cellSize: CELL_SIZE, extent, lines };
}
