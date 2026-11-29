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
      className="relative h-full min-h-[640px] w-full min-w-[920px] overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50 shadow-sm"
    >
      {children}
    </div>
  );
}
