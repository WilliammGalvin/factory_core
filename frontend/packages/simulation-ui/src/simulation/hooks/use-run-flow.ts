import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  createPlaybackState,
  createRunRequest,
  parseSimulationRunResult,
  setPlaybackPlaying,
  setPlaybackSpeed,
  SimulationState,
  type SimulationModel,
  type SimulationPlaybackState,
  type SimulationRunSource,
} from "@orbit/sim-view";
import type { RunFeedback } from "../simulation-mode-control";
import { getHealthUrl, withApiHint } from "./api-hint";
import type { EditorSettings } from "./use-editor-storage";

export interface UseRunFlowOptions {
  fetchFn: typeof fetch;
  runEndpoint: string;
  verifyEndpoint: string;
  apiHint?: string;
  modelRef: { current: SimulationModel };
  settings: EditorSettings;
  scheduleErrorFor: (model: SimulationModel) => string | null;
  setState: Dispatch<SetStateAction<SimulationState>>;
  setPendingSourceId: Dispatch<SetStateAction<string | null>>;
  setMovingBlockId: Dispatch<SetStateAction<string | null>>;
  setLoadingMessage: Dispatch<SetStateAction<string | null>>;
  setSaveMessage: Dispatch<SetStateAction<string>>;
}

/**
 * Health check and the verify-then-run orchestration (including the
 * preflight schedule check), extracted mechanically from the editor
 * component. Owns playback, run source, and run feedback state; the
 * editor keeps mode/selection state and passes its setters in.
 */
export function useRunFlow({
  fetchFn,
  runEndpoint,
  verifyEndpoint,
  apiHint,
  modelRef,
  settings,
  scheduleErrorFor,
  setState: setEditorState,
  setPendingSourceId,
  setMovingBlockId,
  setLoadingMessage,
  setSaveMessage,
}: UseRunFlowOptions) {
  const [playback, setPlayback] = useState<SimulationPlaybackState | null>(
    null,
  );
  const [runSource, setRunSource] = useState<SimulationRunSource | null>(null);
  const [runFeedback, setRunFeedback] = useState<RunFeedback | null>(null);
  const runRequestInFlight = useRef(false);

  useEffect(() => {
    const healthUrl = getHealthUrl(runEndpoint) ?? getHealthUrl(verifyEndpoint);
    if (!healthUrl) {
      return;
    }
    let cancelled = false;
    void fetchFn(healthUrl)
      .then((response) => {
        if (!cancelled && !response.ok) {
          setSaveMessage((previous) =>
            previous
              ? previous
              : withApiHint(
                  healthUrl,
                  `Go API health check failed with status ${response.status}`,
                  apiHint,
                ),
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSaveMessage((previous) =>
            previous
              ? previous
              : withApiHint(healthUrl, "Cannot reach the Go API", apiHint),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [runEndpoint, verifyEndpoint, fetchFn, apiHint]);

  async function handleModeChange(nextState: SimulationState) {
    setEditorState(nextState);
    setPendingSourceId(null);
    setMovingBlockId(null);
    if (nextState !== SimulationState.Running) {
      setPlayback((current) =>
        current ? setPlaybackPlaying(current, false) : current,
      );
    }
    if (nextState !== SimulationState.Running || runRequestInFlight.current) {
      return;
    }

    const scheduleError = scheduleErrorFor(modelRef.current);
    if (scheduleError) {
      setPlayback(null);
      setRunSource(null);
      setRunFeedback({ status: "error", message: scheduleError });
      return;
    }

    runRequestInFlight.current = true;
    setPlayback(null);
    setRunSource(null);
    setLoadingMessage("Running simulation…");
    setRunFeedback({ status: "submitting", message: "Submitting schematic…" });

    try {
      // Verify stays schematic-only; only the run body carries the
      // optional scenario from the model schedule.
      const runRequest = createRunRequest(modelRef.current);
      let verifyResponse: Response;
      try {
        verifyResponse = await fetchFn(verifyEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ schematic: runRequest.schematic }),
        });
      } catch {
        throw new Error(
          withApiHint(
            verifyEndpoint,
            "Design verification failed: cannot reach the Go API",
            apiHint,
          ),
        );
      }
      if (!verifyResponse.ok) {
        const verifyResult: unknown = await verifyResponse
          .json()
          .catch(() => undefined);
        const verifyErrors =
          typeof verifyResult === "object" &&
          verifyResult !== null &&
          "errors" in verifyResult &&
          Array.isArray(verifyResult.errors)
            ? verifyResult.errors.filter(
                (message): message is string => typeof message === "string",
              )
            : [];
        const verifyApiError =
          typeof verifyResult === "object" &&
          verifyResult !== null &&
          "error" in verifyResult &&
          typeof verifyResult.error === "string"
            ? verifyResult.error
            : undefined;
        const detail =
          verifyErrors.join(" ") ||
          verifyApiError ||
          `Design verification failed with status ${verifyResponse.status}.`;
        // Stay in Running (like the network-error path below) so the
        // feedback panel, which only renders in Running, shows these
        // diagnostics instead of bouncing invisibly to Edit.
        setRunSource(null);
        setRunFeedback({
          status: "error",
          message:
            verifyResponse.status === 403 || verifyResponse.status === 503
              ? withApiHint(verifyEndpoint, detail, apiHint)
              : detail,
        });
        return;
      }

      let response: Response;
      try {
        response = await fetchFn(runEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(runRequest),
        });
      } catch {
        throw new Error(
          withApiHint(runEndpoint, "Run request failed: cannot reach the Go API", apiHint),
        );
      }

      const result: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : `Run request failed with status ${response.status}.`;
        if (response.status === 403 || response.status === 503) {
          throw new Error(withApiHint(runEndpoint, message, apiHint));
        }
        throw new Error(message);
      }

      const runResult = parseSimulationRunResult(result);

      setRunSource(runResult.source);
      setRunFeedback({
        status: "completed",
        message:
          runResult.source === "demo"
            ? "Demo/sample events received."
            : "Run response received.",
      });
      setPlayback(
        setPlaybackSpeed(
          createPlaybackState(runResult.events),
          settings.defaultPlaybackSpeed,
        ),
      );
    } catch (error) {
      setRunSource(null);
      setRunFeedback({
        status: "error",
        message:
          error instanceof Error ? error.message : "Simulation run failed.",
      });
    } finally {
      runRequestInFlight.current = false;
      setLoadingMessage(null);
    }
  }

  return {
    playback,
    setPlayback,
    runSource,
    setRunSource,
    runFeedback,
    setRunFeedback,
    handleModeChange,
  };
}
