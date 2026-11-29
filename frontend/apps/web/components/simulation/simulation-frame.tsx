import { SimulationState } from "@orbit/sim-view";
import { SimulationEditor } from "./simulation-editor";

export interface SimulationFrameProps {
  state?: SimulationState;
}

export function SimulationFrame({
  state = SimulationState.Edit,
}: SimulationFrameProps) {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <SimulationEditor state={state} />
    </div>
  );
}
