import type { ReactNode } from "react";
import type { SimulationState } from "@orbit/sim-view";

export interface SimulationFrameProps {
  state: SimulationState;
  children?: ReactNode;
}

export function SimulationFrame({
  state,
  children,
}: SimulationFrameProps) {
  return (
    <div
      data-sim-state={state}
      className="relative flex h-full w-full items-center justify-center"
    >
      {children}
    </div>
  );
}
