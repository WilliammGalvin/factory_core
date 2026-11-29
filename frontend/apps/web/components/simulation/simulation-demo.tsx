"use client";

import { useState } from "react";
import { SimulationState } from "@orbit/sim-view";
import { SimulationFrame } from "./simulation-frame";
import { SimulationModeControl } from "./simulation-mode-control";

export function SimulationDemo() {
  const [state, setState] = useState(SimulationState.Edit);

  return (
    <SimulationFrame state={state}>
      <SimulationModeControl state={state} onStateChange={setState} />
    </SimulationFrame>
  );
}
