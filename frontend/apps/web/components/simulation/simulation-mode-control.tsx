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
  runFeedback: RunFeedback | null;
  onStateChange(state: SimulationState): void;
}

export interface RunFeedback {
  status: "submitting" | "completed" | "error";
  message: string;
  output?: string;
}

export function SimulationModeControl({
  state,
  runFeedback,
  onStateChange,
}: SimulationModeControlProps) {
  return (
    <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 flex-col items-center gap-2">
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
      {runFeedback && (
        <div
          role={runFeedback.status === "error" ? "alert" : "status"}
          aria-live={runFeedback.status === "error" ? "assertive" : "polite"}
          className={`max-w-[min(36rem,calc(100vw-2rem))] rounded-lg border px-3 py-2 text-xs shadow-md ${
            runFeedback.status === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : runFeedback.status === "completed"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-neutral-200 bg-white text-neutral-600"
          }`}
        >
          <p>{runFeedback.message}</p>
          {runFeedback.output && (
            <details className="mt-1">
              <summary className="cursor-pointer font-medium">
                View simulator output
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono">
                {runFeedback.output}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
