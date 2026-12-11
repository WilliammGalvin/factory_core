// Command factory-api is the HTTP front end for the simulator CLI:
// env config, CORS, and the run/verify handlers. All reusable cores
// live in internal/simdomain (validation) and internal/simrunner (CLI
// execution); this package only wires them to HTTP.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"

	"factory_core/backend/internal/simdomain"
	"factory_core/backend/internal/simrunner"
)

const (
	maxRequestBytes = 1 << 20
	runTimeout      = 120 * time.Second
)

type runRequest struct {
	Schematic json.RawMessage `json:"schematic"`
	Scenario  json.RawMessage `json:"scenario,omitempty"`
}

type runResult struct {
	Status string            `json:"status"`
	Source string            `json:"source"`
	Events []json.RawMessage `json:"events"`
}

type verificationResult struct {
	Valid   bool                   `json:"valid"`
	Message string                 `json:"message,omitempty"`
	Errors  []simdomain.Diagnostic `json:"errors,omitempty"`
}

type estimateResult struct {
	EstimatedBytes int64 `json:"estimatedBytes"`
	BudgetBytes    int64 `json:"budgetBytes"`
}

type apiError struct {
	Error string `json:"error"`
}

// simulatorRunner is the seam between the HTTP handlers and CLI
// execution; *simrunner.Runner is the production implementation and
// tests drive it with fake CLI scripts (or other implementations).
type simulatorRunner interface {
	Configured() bool
	Execute(ctx context.Context, payload []byte) ([]json.RawMessage, string, error)
	ExecuteVerification(ctx context.Context, payload []byte) (string, string, error)
}

type server struct {
	runner simulatorRunner
}

func main() {
	cliPath := os.Getenv("FACTORY_SIMULATOR_CLI")
	allowedOrigin := os.Getenv("FACTORY_ALLOWED_ORIGIN")
	address := os.Getenv("FACTORY_API_ADDR")
	if address == "" {
		address = ":8080"
	}

	api := &server{runner: simrunner.NewRunner(cliPath, runTimeout)}
	mux := newMux(api)

	httpServer := &http.Server{
		Addr:              address,
		Handler:           corsMiddleware(allowedOrigin, mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      runTimeout + 5*time.Second,
		IdleTimeout:       60 * time.Second,
	}

	shutdown := make(chan os.Signal, 1)
	signal.Notify(shutdown, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-shutdown
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("HTTP server shutdown failed: %v", err)
		}
	}()

	log.Printf("Factory API listening on %s", address)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("HTTP server failed: %v", err)
	}
}

// newMux registers the API routes. GET /healthz is liveness-only: it
// returns 204 whenever the process is up, even when the simulator CLI is
// not configured (runs/verify then return 503), so it must not be treated
// as a readiness signal.
func newMux(api *server) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/v1/runs", api.run)
	mux.HandleFunc("POST /api/v1/runs/estimate", api.estimate)
	mux.HandleFunc("POST /api/v1/verify", api.verify)
	return mux
}

func corsMiddleware(allowedOrigin string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			if allowedOrigin == "" || origin != allowedOrigin {
				writeError(w, http.StatusForbidden, "Origin is not allowed.")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}

		if r.Method == http.MethodOptions &&
			(r.URL.Path == "/api/v1/runs" || r.URL.Path == "/api/v1/runs/estimate" || r.URL.Path == "/api/v1/verify") {
			w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) run(w http.ResponseWriter, r *http.Request) {
	if s.runner == nil || !s.runner.Configured() {
		writeError(w, http.StatusServiceUnavailable, "FACTORY_SIMULATOR_CLI is not configured.")
		return
	}

	model, scen, payload, ok := decodeRunRequest(w, r)
	if !ok {
		return
	}

	// Pre-flight size budget (KTD10): reject runs whose conservative
	// output estimate exceeds the output cap before invoking the CLI.
	if simrunner.EstimateOutputBytes(model, scen) > simrunner.MaxOutputBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "Estimated simulator output exceeds the 16 MB limit.")
		return
	}

	events, stderr, err := s.runner.Execute(r.Context(), payload)
	if err != nil {
		if errors.Is(err, simrunner.ErrOutputTooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "Simulator output exceeds the 16 MB limit.")
			return
		}
		if writeCLIExitDiagnostics(w, err, stderr) {
			return
		}
		log.Printf("Simulator run failed: %v; stderr: %s", err, stderr)
		writeError(w, http.StatusInternalServerError, simulatorError(err, stderr))
		return
	}
	source := "simulator"
	// Demo fallback: only fires when the CLI emits nothing at all (empty
	// stream). The current CLI streams real events, including
	// day_snapshot lines, so this normally never triggers; when it does,
	// the synthesized events are labeled source=demo (see U1).
	if len(events) == 0 {
		events, err = simdomain.GenerateDemoEvents(model)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Unable to generate demo simulation events.")
			return
		}
		source = "demo"
	}

	writeJSON(w, http.StatusOK, runResult{Status: "completed", Source: source, Events: events})
}

func (s *server) verify(w http.ResponseWriter, r *http.Request) {
	if s.runner == nil || !s.runner.Configured() {
		writeError(w, http.StatusServiceUnavailable, "FACTORY_SIMULATOR_CLI is not configured.")
		return
	}

	_, payload, ok := decodeSchematicRequest(w, r)
	if !ok {
		return
	}
	message, stderr, err := s.runner.ExecuteVerification(r.Context(), payload)
	if err != nil {
		if writeCLIExitDiagnostics(w, err, stderr) {
			return
		}
		log.Printf("Schematic verification failed: %v; stderr: %s", err, stderr)
		writeError(w, http.StatusInternalServerError, simulatorError(err, stderr))
		return
	}

	writeJSON(w, http.StatusOK, verificationResult{Valid: true, Message: message})
}

// estimate handles POST /api/v1/runs/estimate: the same request
// validation as runs (400s, normalized scenario defaults) but no CLI
// execution and no 503 when the CLI is unconfigured. The response
// numbers are exactly the pre-flight EstimateOutputBytes figure a run
// would be judged against, and the 16 MiB output budget.
func (s *server) estimate(w http.ResponseWriter, r *http.Request) {
	model, scen, _, ok := decodeRunRequest(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, estimateResult{
		EstimatedBytes: simrunner.EstimateOutputBytes(model, scen),
		BudgetBytes:    simrunner.MaxOutputBytes,
	})
}

// writeCLIExitDiagnostics maps CLI failures to structured 422s (U8):
// exit 1 (verification diagnostics) always, and exit 2 when the CLI
// emitted structured --diagnostics-json lines (compile/parse/scenario
// diagnostics for a Go-accepted request). Unstructured exit-2 output
// (usage/IO/internal failures) is left to the caller's 500 handling.
// It reports whether it wrote the response.
func writeCLIExitDiagnostics(w http.ResponseWriter, err error, stderr string) bool {
	var exitError *exec.ExitError
	if !errors.As(err, &exitError) {
		return false
	}
	switch exitError.ExitCode() {
	case 1:
		writeJSON(w, http.StatusUnprocessableEntity, verificationResult{
			Valid:  false,
			Errors: simdomain.DiagnosticsFromStderr(stderr),
		})
		return true
	case 2:
		diagnostics, ok := simdomain.ParseDiagnostics(stderr)
		if !ok {
			return false
		}
		writeJSON(w, http.StatusUnprocessableEntity, verificationResult{
			Valid:  false,
			Errors: diagnostics,
		})
		return true
	}
	return false
}

// decodeSchematicRequest decodes a verify request: schematic-only. A
// scenario field, if sent, is ignored (neither validated nor forwarded).
func decodeSchematicRequest(w http.ResponseWriter, r *http.Request) (simdomain.Schematic, []byte, bool) {
	model, _, payload, ok := decodeRequest(w, r, false)
	return model, payload, ok
}

// decodeRunRequest decodes a run request. When a scenario is present it is
// validated and forwarded to the CLI as an envelope
// {"schematic": {...}, "scenario": {...}}; without one the CLI receives
// the bare schematic (the CLI accepts both and applies scenario defaults).
func decodeRunRequest(w http.ResponseWriter, r *http.Request) (simdomain.Schematic, simdomain.Scenario, []byte, bool) {
	return decodeRequest(w, r, true)
}

func decodeRequest(w http.ResponseWriter, r *http.Request, forRun bool) (simdomain.Schematic, simdomain.Scenario, []byte, bool) {
	body := http.MaxBytesReader(w, r.Body, maxRequestBytes)
	defer body.Close()
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	var request runRequest
	if err := decoder.Decode(&request); err != nil {
		var maxBytesError *http.MaxBytesError
		if errors.As(err, &maxBytesError) {
			writeError(w, http.StatusRequestEntityTooLarge, "Request body exceeds the 1 MB limit.")
			return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
		}
		writeError(w, http.StatusBadRequest, "Request body must be valid JSON with a schematic.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Request body must contain exactly one JSON value.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}
	if len(request.Schematic) == 0 || bytes.Equal(bytes.TrimSpace(request.Schematic), []byte("null")) {
		writeError(w, http.StatusBadRequest, "Request must include a schematic.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}

	var model simdomain.Schematic
	if err := simdomain.ValidateSchematicFields(request.Schematic); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}
	if err := simdomain.DecodeStrict(request.Schematic, &model); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}
	if err := simdomain.ValidateSchematic(model); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}

	payload, err := json.Marshal(model)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Unable to encode schematic for simulator.")
		return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
	}

	scen := simdomain.DefaultScenario()
	if forRun && len(request.Scenario) > 0 {
		blockIDs := make(map[string]struct{}, len(model.Blocks))
		processorBlockIDs := make(map[string]struct{}, len(model.Blocks))
		for _, item := range model.Blocks {
			blockIDs[item.ID] = struct{}{}
			if !item.Config.Enabled {
				continue
			}
			for _, rawPart := range item.Config.Parts {
				var header struct {
					Type string `json:"type"`
				}
				if err := json.Unmarshal(rawPart, &header); err == nil && header.Type == "processor" {
					processorBlockIDs[item.ID] = struct{}{}
				}
			}
		}
		parsed, err := simdomain.ValidateScenario(request.Scenario, blockIDs, processorBlockIDs)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
		}
		scen = parsed
		envelope, err := json.Marshal(struct {
			Schematic json.RawMessage `json:"schematic"`
			Scenario  json.RawMessage `json:"scenario"`
		}{Schematic: payload, Scenario: request.Scenario})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Unable to encode schematic for simulator.")
			return simdomain.Schematic{}, simdomain.Scenario{}, nil, false
		}
		payload = envelope
	}
	return model, scen, payload, true
}

func simulatorError(err error, stderr string) string {
	if stderr != "" {
		return stderr
	}
	return err.Error()
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, apiError{Error: message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("Unable to write HTTP response: %v", err)
	}
}
