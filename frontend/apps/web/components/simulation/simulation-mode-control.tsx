import { Eye, Pencil, Play } from "lucide-react";
import { SimulationState } from "@orbit/sim-view";

const MODES = [
  { state: SimulationState.Edit, label: "Edit", Icon: Pencil },
  { state: SimulationState.Viewing, label: "View", Icon: Eye },
  { state: SimulationState.Running, label: "Run", Icon: Play },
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
    <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2">
      <div
        aria-label="Simulation mode"
        role="group"
        className="inline-flex items-center gap-1 rounded-xl border border-neutral-200 bg-white p-1 shadow-md"
      >
        {MODES.map(({ state: mode, label, Icon }) => {
          const selected = mode === state;

          return (
            <button
              key={mode}
              type="button"
              aria-pressed={selected}
              title={label}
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
          );
        })}
      </div>
    </div>
  );
}
