import type { SimulationState } from "@orbit/sim-view";
import { SimulationGrid } from "./simulation-grid";

export interface SimulationEditorProps {
  state: SimulationState;
}

export function SimulationEditor({ state }: SimulationEditorProps) {
  return <SimulationGrid state={state} />;
}
