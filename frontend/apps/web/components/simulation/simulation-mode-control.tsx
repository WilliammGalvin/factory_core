import { Eye, Pencil, Play } from "lucide-react";
import {
  SimulationState,
  type SimulationEvent,
} from "@orbit/sim-view";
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
  events?: SimulationEvent[];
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
          {runFeedback.events && runFeedback.events.length > 0 ? (
            <details className="mt-1">
              <summary className="cursor-pointer font-medium">
                View {runFeedback.events.length} simulation events
              </summary>
              <ol
                aria-label="Simulation events"
                className="mt-2 max-h-64 space-y-2 overflow-auto"
              >
                {runFeedback.events.map((event, index) => (
                  <li
                    key={`${event.seq}-${index}`}
                    className="rounded border border-neutral-200 bg-white/70 p-2"
                  >
                    <div className="flex items-center justify-between gap-3 font-medium">
                      <span>{event.type.replaceAll("_", " ")}</span>
                      <span className="shrink-0 font-mono">
                        t={event.time}
                      </span>
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap break-words font-mono">
                      {JSON.stringify(event.payload)}
                    </pre>
                  </li>
                ))}
              </ol>
            </details>
          ) : runFeedback.status === "completed" ? (
            <p className="mt-1 text-neutral-500">No events were emitted.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
