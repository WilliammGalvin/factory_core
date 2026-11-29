import { Eye, Pencil, Play } from "lucide-react";
import { SimulationState } from "@orbit/sim-view";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../ui/tooltip";

const MODES = [
  { state: SimulationState.Edit, label: "Edit", description: "Place and configure blocks, and connect them.", Icon: Pencil },
  { state: SimulationState.Viewing, label: "View", description: "Inspect the simulation without editing.", Icon: Eye },
  { state: SimulationState.Running, label: "Run", description: "Run the simulation.", Icon: Play },
];

export interface SimulationModeControlProps {
  state: SimulationState;
  onStateChange(state: SimulationState): void;
}

export function SimulationModeControl({
  state,
  onStateChange,
}: SimulationModeControlProps) {
  return (
    <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2">
      <div
        aria-label="Simulation mode"
        role="group"
        className="inline-flex items-center gap-1 rounded-xl border border-neutral-200 bg-white p-1 shadow-md"
      >
        {MODES.map(({ state: mode, label, description, Icon }) => {
          const selected = mode === state;

          return (
            <Tooltip key={mode}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onStateChange(mode)}
                  className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                    selected
                      ? "bg-indigo-600 text-white"
                      : "text-neutral-600 hover:bg-neutral-100"
                  }`}
                >
                  <Icon aria-hidden="true" size={16} />
                  <span>{label}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <p className="font-medium">{label} mode</p>
                <p className="text-neutral-300">{description}</p>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}
