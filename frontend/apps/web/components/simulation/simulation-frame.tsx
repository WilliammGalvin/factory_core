import type { ReactNode } from "react";
import type { SimulationState } from "@orbit/sim-view";
import { SimulationGrid } from "./simulation-grid";

export interface SimulationFrameProps {
  state: SimulationState;
  children?: ReactNode;
}

export function SimulationFrame({
  state,
  children,
}: SimulationFrameProps) {
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <SimulationGrid state={state} />
      {children}
    </div>
  );
}
