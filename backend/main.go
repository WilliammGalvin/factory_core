package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"sort"
	"strings"
	"syscall"
	"time"
)

const (
	maxRequestBytes = 1 << 20
	maxOutputBytes  = 16 << 20
	maxErrorBytes   = 16 << 10
	maxSafeInteger  = int64(1<<53 - 1)
	runTimeout      = 120 * time.Second
)

var errOutputTooLarge = fmt.Errorf("simulator output exceeded the %d MiB limit", maxOutputBytes>>20)

type runRequest struct {
	Schematic json.RawMessage `json:"schematic"`
	Scenario  json.RawMessage `json:"scenario,omitempty"`
}

// scenario is the normalized (defaults applied) form of the optional
// scenario section of a run request. Every field is optional on the wire;
// absent fields take the defaults in defaultScenario.
type scenario struct {
	HorizonDays int64              `json:"horizonDays"`
	WarmupDays  int64              `json:"warmupDays"`
	Seed        int64              `json:"seed"`
	Orders      []scenarioOrder    `json:"orders"`
	Calendars   []scenarioCalendar `json:"calendars"`
}

type scenarioOrder struct {
	ID         string `json:"id"`
	Item       string `json:"item"`
	Quantity   int64  `json:"quantity"`
	ReleaseDay int64  `json:"releaseDay"`
	DueDay     *int64 `json:"dueDay,omitempty"`
	Priority   *int64 `json:"priority,omitempty"`
}

type scenarioCalendar struct {
	BlockID    string           `json:"blockId"`
	PeriodDays int64            `json:"periodDays"`
	Windows    []scenarioWindow `json:"windows"`
}

type scenarioWindow struct {
	StartDay int64 `json:"startDay"`
	EndDay   int64 `json:"endDay"`
}

func defaultScenario() scenario {
	return scenario{
		HorizonDays: 365,
		WarmupDays:  0,
		Seed:        1,
		Orders:      []scenarioOrder{},
		Calendars:   []scenarioCalendar{},
	}
}

type schematic struct {
	SchemaVersion string       `json:"schemaVersion"`
	Grid          grid         `json:"grid"`
	Blocks        []block      `json:"blocks"`
	Connections   []connection `json:"connections"`
}

type grid struct {
	Columns          int    `json:"columns"`
	Rows             int    `json:"rows"`
	CoordinateSystem string `json:"coordinateSystem"`
}

type block struct {
	ID       string      `json:"id"`
	Name     string      `json:"name"`
	Position position    `json:"position"`
	Config   blockConfig `json:"config"`
}

type position struct {
	Column int `json:"column"`
	Row    int `json:"row"`
}

type blockConfig struct {
	CapacityPerMinute float64           `json:"capacityPerMinute"`
	Enabled           bool              `json:"enabled"`
	Parts             []json.RawMessage `json:"parts,omitempty"`
}

type connection struct {
	ID         string `json:"id"`
	From       string `json:"from"`
	To         string `json:"to"`
	DelayTicks int64  `json:"delayTicks,omitempty"`
}

type runResult struct {
	Status string            `json:"status"`
	Source string            `json:"source"`
	Events []json.RawMessage `json:"events"`
}

type verificationResult struct {
	Valid   bool     `json:"valid"`
	Message string   `json:"message,omitempty"`
	Errors  []string `json:"errors,omitempty"`
}

type apiError struct {
	Error string `json:"error"`
}

type server struct {
	cliPath string
	timeout time.Duration
}

func main() {
	cliPath := os.Getenv("FACTORY_SIMULATOR_CLI")
	allowedOrigin := os.Getenv("FACTORY_ALLOWED_ORIGIN")
	address := os.Getenv("FACTORY_API_ADDR")
	if address == "" {
		address = ":8080"
	}

	api := &server{cliPath: cliPath, timeout: runTimeout}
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
			(r.URL.Path == "/api/v1/runs" || r.URL.Path == "/api/v1/verify") {
			w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) run(w http.ResponseWriter, r *http.Request) {
	if s.cliPath == "" {
		writeError(w, http.StatusServiceUnavailable, "FACTORY_SIMULATOR_CLI is not configured.")
		return
	}

	model, scen, payload, ok := decodeRunRequest(w, r)
	if !ok {
		return
	}

	// Pre-flight size budget (KTD10): reject runs whose conservative
	// output estimate exceeds the output cap before invoking the CLI.
	if estimateOutputBytes(model, scen) > maxOutputBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "Estimated simulator output exceeds the 16 MB limit.")
		return
	}

	events, stderr, err := s.execute(r.Context(), payload)
	if err != nil {
		if errors.Is(err, errOutputTooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "Simulator output exceeds the 16 MB limit.")
			return
		}
		var exitError *exec.ExitError
		if errors.As(err, &exitError) && exitError.ExitCode() == 1 {
			diagnostics := strings.Split(strings.TrimSpace(stderr), "\n")
			for index := range diagnostics {
				diagnostics[index] = strings.TrimPrefix(diagnostics[index], "error: ")
			}
			writeJSON(w, http.StatusUnprocessableEntity, verificationResult{
				Valid:  false,
				Errors: diagnostics,
			})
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
		events, err = generateDemoEvents(model)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Unable to generate demo simulation events.")
			return
		}
		source = "demo"
	}

	writeJSON(w, http.StatusOK, runResult{Status: "completed", Source: source, Events: events})
}

func (s *server) verify(w http.ResponseWriter, r *http.Request) {
	if s.cliPath == "" {
		writeError(w, http.StatusServiceUnavailable, "FACTORY_SIMULATOR_CLI is not configured.")
		return
	}

	_, payload, ok := decodeSchematicRequest(w, r)
	if !ok {
		return
	}
	message, stderr, err := s.executeVerification(r.Context(), payload)
	if err != nil {
		var exitError *exec.ExitError
		if errors.As(err, &exitError) && exitError.ExitCode() == 1 {
			diagnostics := strings.Split(strings.TrimSpace(stderr), "\n")
			for index := range diagnostics {
				diagnostics[index] = strings.TrimPrefix(diagnostics[index], "error: ")
			}
			writeJSON(w, http.StatusUnprocessableEntity, verificationResult{
				Valid:  false,
				Errors: diagnostics,
			})
			return
		}
		log.Printf("Schematic verification failed: %v; stderr: %s", err, stderr)
		writeError(w, http.StatusInternalServerError, simulatorError(err, stderr))
		return
	}

	writeJSON(w, http.StatusOK, verificationResult{Valid: true, Message: message})
}

// decodeSchematicRequest decodes a verify request: schematic-only. A
// scenario field, if sent, is ignored (neither validated nor forwarded).
func decodeSchematicRequest(w http.ResponseWriter, r *http.Request) (schematic, []byte, bool) {
	model, _, payload, ok := decodeRequest(w, r, false)
	return model, payload, ok
}

// decodeRunRequest decodes a run request. When a scenario is present it is
// validated and forwarded to the CLI as an envelope
// {"schematic": {...}, "scenario": {...}}; without one the CLI receives
// the bare schematic (the CLI accepts both and applies scenario defaults).
func decodeRunRequest(w http.ResponseWriter, r *http.Request) (schematic, scenario, []byte, bool) {
	return decodeRequest(w, r, true)
}

func decodeRequest(w http.ResponseWriter, r *http.Request, forRun bool) (schematic, scenario, []byte, bool) {
	body := http.MaxBytesReader(w, r.Body, maxRequestBytes)
	defer body.Close()
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	var request runRequest
	if err := decoder.Decode(&request); err != nil {
		var maxBytesError *http.MaxBytesError
		if errors.As(err, &maxBytesError) {
			writeError(w, http.StatusRequestEntityTooLarge, "Request body exceeds the 1 MB limit.")
			return schematic{}, scenario{}, nil, false
		}
		writeError(w, http.StatusBadRequest, "Request body must be valid JSON with a schematic.")
		return schematic{}, scenario{}, nil, false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Request body must contain exactly one JSON value.")
		return schematic{}, scenario{}, nil, false
	}
	if len(request.Schematic) == 0 || bytes.Equal(bytes.TrimSpace(request.Schematic), []byte("null")) {
		writeError(w, http.StatusBadRequest, "Request must include a schematic.")
		return schematic{}, scenario{}, nil, false
	}

	var model schematic
	if err := validateSchematicFields(request.Schematic); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return schematic{}, scenario{}, nil, false
	}
	if err := decodeStrict(request.Schematic, &model); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return schematic{}, scenario{}, nil, false
	}
	if err := validateSchematic(model); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return schematic{}, scenario{}, nil, false
	}

	payload, err := json.Marshal(model)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Unable to encode schematic for simulator.")
		return schematic{}, scenario{}, nil, false
	}

	scen := defaultScenario()
	if forRun && len(request.Scenario) > 0 {
		blockIDs := make(map[string]struct{}, len(model.Blocks))
		for _, item := range model.Blocks {
			blockIDs[item.ID] = struct{}{}
		}
		parsed, err := validateScenario(request.Scenario, blockIDs)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return schematic{}, scenario{}, nil, false
		}
		scen = parsed
		envelope, err := json.Marshal(struct {
			Schematic json.RawMessage `json:"schematic"`
			Scenario  json.RawMessage `json:"scenario"`
		}{Schematic: payload, Scenario: request.Scenario})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Unable to encode schematic for simulator.")
			return schematic{}, scenario{}, nil, false
		}
		payload = envelope
	}
	return model, scen, payload, true
}

// validateScenario validates the optional scenario section of a run
// request against the schematic's block ids. Any subset of the top-level
// fields may be present (absent fields take defaults); unknown keys at
// any level are rejected. All bounds violations are 400s.
func validateScenario(raw json.RawMessage, blockIDs map[string]struct{}) (scenario, error) {
	fail := func(message string) (scenario, error) {
		return scenario{}, errors.New(message)
	}
	fields, err := decodeScenarioObject(raw)
	if err != nil {
		return fail("Scenario must be an object.")
	}
	if !hasOnlyKeys(fields, "horizonDays", "warmupDays", "seed", "orders", "calendars") {
		return fail("Scenario contains an unsupported field.")
	}

	scen := defaultScenario()
	if value, present := fields["horizonDays"]; present {
		horizon, err := scenarioInt(value)
		if err != nil || horizon < 1 {
			return fail("Scenario horizonDays must be an integer of at least 1.")
		}
		scen.HorizonDays = horizon
	}
	if value, present := fields["warmupDays"]; present {
		warmup, err := scenarioInt(value)
		if err != nil {
			return fail("Scenario warmupDays must be an integer.")
		}
		scen.WarmupDays = warmup
	}
	if scen.WarmupDays < 0 || scen.WarmupDays >= scen.HorizonDays {
		return fail("Scenario warmupDays must satisfy 0 <= warmupDays < horizonDays.")
	}
	if value, present := fields["seed"]; present {
		seed, err := scenarioInt(value)
		if err != nil || seed < 0 {
			return fail("Scenario seed must be an integer between 0 and 9007199254740991.")
		}
		scen.Seed = seed
	}

	if value, present := fields["orders"]; present {
		rawOrders, err := decodeScenarioArray(value)
		if err != nil {
			return fail("Scenario orders must be an array.")
		}
		orders := make([]scenarioOrder, 0, len(rawOrders))
		seenIDs := make(map[string]struct{}, len(rawOrders))
		for _, rawOrder := range rawOrders {
			orderFields, err := decodeScenarioObject(rawOrder)
			if err != nil || !hasOnlyKeys(orderFields, "id", "item", "quantity", "releaseDay", "dueDay", "priority") {
				return fail("Scenario orders entries contain unsupported fields.")
			}
			order := scenarioOrder{}
			idRaw, ok := orderFields["id"]
			if !ok {
				return fail("Scenario order id is required.")
			}
			id, err := scenarioString(idRaw)
			if err != nil {
				return fail("Scenario order id must be a non-empty string.")
			}
			order.ID = id
			if _, duplicate := seenIDs[id]; duplicate {
				return fail("Scenario order ids must be unique.")
			}
			seenIDs[id] = struct{}{}
			itemRaw, ok := orderFields["item"]
			if !ok {
				return fail("Scenario order item is required.")
			}
			item, err := scenarioString(itemRaw)
			if err != nil {
				return fail("Scenario order item must be a non-empty string.")
			}
			order.Item = item
			quantityRaw, ok := orderFields["quantity"]
			if !ok {
				return fail("Scenario order quantity is required.")
			}
			quantity, err := scenarioInt(quantityRaw)
			if err != nil || quantity < 1 {
				return fail("Scenario order quantity must be an integer of at least 1.")
			}
			order.Quantity = quantity
			releaseRaw, ok := orderFields["releaseDay"]
			if !ok {
				return fail("Scenario order releaseDay is required.")
			}
			releaseDay, err := scenarioInt(releaseRaw)
			if err != nil || releaseDay < 0 || releaseDay >= scen.HorizonDays {
				return fail("Scenario order releaseDay must satisfy 0 <= releaseDay < horizonDays.")
			}
			order.ReleaseDay = releaseDay
			if dueRaw, present := orderFields["dueDay"]; present {
				dueDay, err := scenarioInt(dueRaw)
				if err != nil || dueDay < releaseDay {
					return fail("Scenario order dueDay must not be before releaseDay.")
				}
				order.DueDay = &dueDay
			}
			if priorityRaw, present := orderFields["priority"]; present {
				priority, err := scenarioInt(priorityRaw)
				if err != nil {
					return fail("Scenario order priority must be a safe integer.")
				}
				order.Priority = &priority
			}
			orders = append(orders, order)
		}
		scen.Orders = orders
	}

	if value, present := fields["calendars"]; present {
		rawCalendars, err := decodeScenarioArray(value)
		if err != nil {
			return fail("Scenario calendars must be an array.")
		}
		calendars := make([]scenarioCalendar, 0, len(rawCalendars))
		seenBlocks := make(map[string]struct{}, len(rawCalendars))
		for _, rawCalendar := range rawCalendars {
			calendarFields, err := decodeScenarioObject(rawCalendar)
			if err != nil || !hasExactKeys(calendarFields, "blockId", "periodDays", "windows") {
				return fail("Scenario calendars entries must have exactly blockId, periodDays, and windows.")
			}
			blockID, err := scenarioString(calendarFields["blockId"])
			if err != nil {
				return fail("Scenario calendar blockId must be a non-empty string.")
			}
			if _, known := blockIDs[blockID]; !known {
				return fail("Scenario calendar blockId must reference a schematic block.")
			}
			if _, duplicate := seenBlocks[blockID]; duplicate {
				return fail("Scenario calendar blockIds must be unique.")
			}
			seenBlocks[blockID] = struct{}{}
			periodDays, err := scenarioInt(calendarFields["periodDays"])
			if err != nil || periodDays < 1 {
				return fail("Scenario calendar periodDays must be an integer of at least 1.")
			}
			rawWindows, err := decodeScenarioArray(calendarFields["windows"])
			if err != nil {
				return fail("Scenario calendar windows must be an array.")
			}
			windows := make([]scenarioWindow, 0, len(rawWindows))
			for _, rawWindow := range rawWindows {
				windowFields, err := decodeScenarioObject(rawWindow)
				if err != nil || !hasExactKeys(windowFields, "startDay", "endDay") {
					return fail("Scenario calendar windows must have exactly startDay and endDay.")
				}
				startDay, err := scenarioInt(windowFields["startDay"])
				if err != nil {
					return fail("Scenario calendar window startDay must be an integer.")
				}
				endDay, err := scenarioInt(windowFields["endDay"])
				if err != nil || startDay < 0 || startDay >= endDay || endDay > periodDays {
					return fail("Scenario calendar windows must satisfy 0 <= startDay < endDay <= periodDays.")
				}
				windows = append(windows, scenarioWindow{StartDay: startDay, EndDay: endDay})
			}
			calendars = append(calendars, scenarioCalendar{
				BlockID: blockID, PeriodDays: periodDays, Windows: windows,
			})
		}
		scen.Calendars = calendars
	}
	return scen, nil
}

func hasOnlyKeys(value map[string]json.RawMessage, keys ...string) bool {
	allowed := make(map[string]struct{}, len(keys))
	for _, key := range keys {
		allowed[key] = struct{}{}
	}
	for key := range value {
		if _, exists := allowed[key]; !exists {
			return false
		}
	}
	return true
}

func decodeScenarioObject(raw json.RawMessage) (map[string]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, errors.New("expected a JSON object")
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &object); err != nil || object == nil {
		return nil, errors.New("expected a JSON object")
	}
	return object, nil
}

func decodeScenarioArray(raw json.RawMessage) ([]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return nil, errors.New("expected a JSON array")
	}
	var array []json.RawMessage
	if err := json.Unmarshal(trimmed, &array); err != nil {
		return nil, errors.New("expected a JSON array")
	}
	if array == nil {
		array = []json.RawMessage{}
	}
	return array, nil
}

func scenarioInt(raw json.RawMessage) (int64, error) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return 0, errors.New("null is not an integer")
	}
	var value int64
	if err := json.Unmarshal(raw, &value); err != nil ||
		value < -maxSafeInteger || value > maxSafeInteger {
		return 0, errors.New("not a safe integer")
	}
	return value, nil
}

func scenarioString(raw json.RawMessage) (string, error) {
	var value string
	if err := json.Unmarshal(raw, &value); err != nil || strings.TrimSpace(value) == "" {
		return "", errors.New("not a non-empty string")
	}
	return value, nil
}

// estimateOutputBytes returns a conservative upper bound, in bytes, on
// the NDJSON output of one run, using the schematic and the normalized
// scenario (defaults applied). Runs whose estimate exceeds
// maxOutputBytes are rejected with 413 before the CLI is invoked; the
// capped stdout buffer in execute remains the hard backstop.
//
// Formula:
//
//	estimate = horizonDays * (snapshotUpperBound + perDayEventUpperBound)
//
// snapshotUpperBound is one day_snapshot line: a fixed envelope allowance
// plus per-entry allowances for every buffer, resource, and job that can
// appear. Buffers are counted generously (explicit buffer parts plus the
// synthesized in/out buffers each processor and connection can create);
// resources are one per processor block; jobs are bounded by the entity
// counts (processors, connections, orders, blocks).
//
// perDayEventUpperBound counts events per day at 256 bytes each
// (generous versus typical ~110-byte lines):
//   - sources: ceil(quantityPerCycle / intervalTicks) units/day (the
//     compiler maps intervalTicks to days). Each unit can emit a
//     job_created plus stock changes, so units are counted, not cycles.
//   - orders: ceil(orderQuantityTotal / horizonDays) units/day inflow,
//     plus two amortized order lifecycle events per order.
//   - processors: processing takes at least one day, so at most one
//     start and one completion per block per day, plus one interrupt
//     of slack (3 per processor block per day).
//   - transports: each inflow unit can cross each connection once per
//     day (job_moved), and each arrival can emit a stock_changed.
//   - sinks: quantityPerCycle units/day consumed, counted as stock
//     events, plus one stock_out allowance per sink block per day.
//   - stock changes: at most 2 per buffer per day plus per-unit touches
//     from inflow, processors, sinks, and transports; buffer turnover
//     is amortized as ceil((capacity + initialStock) / horizonDays)
//     units/day, so a huge capacity over a short horizon is expensive.
//   - resource events: failure/repair slack of 2 per processor block
//     per day plus one shift allowance per calendar window.
//
// The block capacityPerMinute daily gate is intentionally not used to
// cap these terms (the estimate stays a pure upper bound on the
// configured quantities). All arithmetic saturates at a huge cap so
// absurd-but-valid integers yield a 413 instead of overflowing.
func estimateOutputBytes(model schematic, scen scenario) int64 {
	const bytesPerEvent = int64(256)

	horizon := scen.HorizonDays
	if horizon <= 0 {
		horizon = defaultScenario().HorizonDays
	}

	type estimateSourcePart struct {
		Item             string `json:"item"`
		QuantityPerCycle int64  `json:"quantityPerCycle"`
		IntervalTicks    int64  `json:"intervalTicks"`
	}
	type estimateBufferPart struct {
		Item         string `json:"item"`
		Capacity     int64  `json:"capacity"`
		InitialStock int64  `json:"initialStock"`
	}
	type estimateSinkPart struct {
		Item             string `json:"item"`
		QuantityPerCycle int64  `json:"quantityPerCycle"`
	}

	var enabledBlocks, processorBlocks, explicitBuffers, sinkBlocks int64
	var sourceUnitsPerDay, sinkUnitsPerDay int64
	var bufferCapacityTotal, initialStockTotal int64
	maxIDBytes, maxItemBytes := 0, 0
	for _, item := range model.Blocks {
		if len(item.ID) > maxIDBytes {
			maxIDBytes = len(item.ID)
		}
	}
	for _, item := range model.Blocks {
		if !item.Config.Enabled {
			continue
		}
		enabledBlocks++
		for _, rawPart := range item.Config.Parts {
			var header struct {
				Type string `json:"type"`
			}
			if err := json.Unmarshal(rawPart, &header); err != nil {
				continue
			}
			switch header.Type {
			case "source":
				var part estimateSourcePart
				if err := json.Unmarshal(rawPart, &part); err != nil {
					continue
				}
				interval := part.IntervalTicks
				if interval <= 0 {
					interval = 1
				}
				sourceUnitsPerDay = addSaturating(sourceUnitsPerDay,
					ceilDivSaturating(nonNegative(part.QuantityPerCycle), interval))
				if len(part.Item) > maxItemBytes {
					maxItemBytes = len(part.Item)
				}
			case "processor":
				processorBlocks = addSaturating(processorBlocks, 1)
			case "buffer":
				var part estimateBufferPart
				if err := json.Unmarshal(rawPart, &part); err != nil {
					continue
				}
				explicitBuffers = addSaturating(explicitBuffers, 1)
				bufferCapacityTotal = addSaturating(bufferCapacityTotal, nonNegative(part.Capacity))
				initialStockTotal = addSaturating(initialStockTotal, nonNegative(part.InitialStock))
				if len(part.Item) > maxItemBytes {
					maxItemBytes = len(part.Item)
				}
			case "sink":
				var part estimateSinkPart
				if err := json.Unmarshal(rawPart, &part); err != nil {
					continue
				}
				sinkBlocks = addSaturating(sinkBlocks, 1)
				sinkUnitsPerDay = addSaturating(sinkUnitsPerDay, nonNegative(part.QuantityPerCycle))
				if len(part.Item) > maxItemBytes {
					maxItemBytes = len(part.Item)
				}
			}
		}
	}

	var orderUnitsTotal int64
	for _, order := range scen.Orders {
		orderUnitsTotal = addSaturating(orderUnitsTotal, nonNegative(order.Quantity))
	}
	var calendarWindows int64
	for _, calendar := range scen.Calendars {
		calendarWindows = addSaturating(calendarWindows, int64(len(calendar.Windows)))
	}

	orderUnitsPerDay := ceilDivSaturating(orderUnitsTotal, horizon)
	bufferTurnoverPerDay := ceilDivSaturating(
		addSaturating(bufferCapacityTotal, initialStockTotal), horizon)
	inflowPerDay := addSaturating(addSaturating(sourceUnitsPerDay, orderUnitsPerDay),
		bufferTurnoverPerDay)

	connections := int64(len(model.Connections))
	buffersUpper := explicitBuffers
	buffersUpper = addSaturating(buffersUpper, mulSaturating(2, processorBlocks))
	buffersUpper = addSaturating(buffersUpper, mulSaturating(2, connections))
	buffersUpper = addSaturating(buffersUpper, enabledBlocks)
	jobsUpper := processorBlocks
	jobsUpper = addSaturating(jobsUpper, connections)
	jobsUpper = addSaturating(jobsUpper, int64(len(scen.Orders)))
	jobsUpper = addSaturating(jobsUpper, enabledBlocks)

	bufferEntryBytes := int64(96 + maxIDBytes + maxItemBytes)
	resourceEntryBytes := int64(96 + maxIDBytes)
	jobEntryBytes := int64(128 + 2*maxIDBytes + maxItemBytes)
	snapshotBytes := int64(96)
	snapshotBytes = addSaturating(snapshotBytes, mulSaturating(buffersUpper, bufferEntryBytes))
	snapshotBytes = addSaturating(snapshotBytes, mulSaturating(processorBlocks, resourceEntryBytes))
	snapshotBytes = addSaturating(snapshotBytes, mulSaturating(jobsUpper, jobEntryBytes))

	transportEvents := mulSaturating(inflowPerDay, connections)
	stockEvents := mulSaturating(2, buffersUpper)
	stockEvents = addSaturating(stockEvents, inflowPerDay)
	stockEvents = addSaturating(stockEvents, mulSaturating(2, processorBlocks))
	stockEvents = addSaturating(stockEvents, sinkUnitsPerDay)
	stockEvents = addSaturating(stockEvents, transportEvents)

	eventsPerDay := sourceUnitsPerDay
	eventsPerDay = addSaturating(eventsPerDay, mulSaturating(2, ceilDivSaturating(int64(len(scen.Orders)), horizon)))
	eventsPerDay = addSaturating(eventsPerDay, mulSaturating(3, processorBlocks))
	eventsPerDay = addSaturating(eventsPerDay, transportEvents)
	eventsPerDay = addSaturating(eventsPerDay, stockEvents)
	eventsPerDay = addSaturating(eventsPerDay, sinkBlocks)
	eventsPerDay = addSaturating(eventsPerDay, mulSaturating(2, processorBlocks))
	eventsPerDay = addSaturating(eventsPerDay, calendarWindows)

	perDayBytes := addSaturating(snapshotBytes, mulSaturating(eventsPerDay, bytesPerEvent))
	return mulSaturating(horizon, perDayBytes)
}

func nonNegative(value int64) int64 {
	if value < 0 {
		return 0
	}
	return value
}

func ceilDivSaturating(quantity, divisor int64) int64 {
	if quantity <= 0 {
		return 0
	}
	if divisor <= 0 {
		divisor = 1
	}
	return (quantity-1)/divisor + 1
}

func addSaturating(a, b int64) int64 {
	const estimateCap = int64(1) << 62
	if a >= estimateCap || b >= estimateCap || a > estimateCap-b {
		return estimateCap
	}
	return a + b
}

func mulSaturating(a, b int64) int64 {
	const estimateCap = int64(1) << 62
	if a <= 0 || b <= 0 {
		return 0
	}
	if a > estimateCap/b {
		return estimateCap
	}
	return a * b
}

func decodeStrict(data []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("expected exactly one JSON value")
	}
	return nil
}

func validateSchematicFields(data []byte) error {
	var root map[string]json.RawMessage
	if err := json.Unmarshal(data, &root); err != nil ||
		!hasExactKeys(root, "schemaVersion", "grid", "blocks", "connections") {
		return errors.New("invalid schematic object")
	}

	var rawGrid map[string]json.RawMessage
	if err := json.Unmarshal(root["grid"], &rawGrid); err != nil ||
		!hasExactKeys(rawGrid, "columns", "rows", "coordinateSystem") {
		return errors.New("invalid grid object")
	}

	var blocks []json.RawMessage
	if err := json.Unmarshal(root["blocks"], &blocks); err != nil || blocks == nil {
		return errors.New("invalid blocks array")
	}
	for _, rawBlock := range blocks {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(rawBlock, &fields); err != nil ||
			!hasExactKeys(fields, "id", "name", "position", "config") {
			return errors.New("invalid block object")
		}
		var rawPosition map[string]json.RawMessage
		if err := json.Unmarshal(fields["position"], &rawPosition); err != nil ||
			!hasExactKeys(rawPosition, "column", "row") {
			return errors.New("invalid block position")
		}
		var rawConfig map[string]json.RawMessage
		if err := json.Unmarshal(fields["config"], &rawConfig); err != nil ||
			(!hasExactKeys(rawConfig, "capacityPerMinute", "enabled") &&
				!hasExactKeys(rawConfig, "capacityPerMinute", "enabled", "parts")) {
			return errors.New("invalid block config")
		}
		if rawParts, hasParts := rawConfig["parts"]; hasParts {
			var parts []json.RawMessage
			if err := json.Unmarshal(rawParts, &parts); err != nil || parts == nil {
				return errors.New("invalid block parts array")
			}
			seenParts := make(map[string]struct{}, len(parts))
			for _, rawPart := range parts {
				partType, err := validateFactoryPart(rawPart)
				if err != nil {
					return err
				}
				if _, exists := seenParts[partType]; exists {
					return errors.New("block part types must be unique")
				}
				seenParts[partType] = struct{}{}
			}
		}
	}

	var connections []json.RawMessage
	if err := json.Unmarshal(root["connections"], &connections); err != nil || connections == nil {
		return errors.New("invalid connections array")
	}
	for _, rawConnection := range connections {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(rawConnection, &fields); err != nil ||
			(!hasExactKeys(fields, "id", "from", "to") &&
				!hasExactKeys(fields, "id", "from", "to", "delayTicks")) {
			return errors.New("invalid connection object")
		}
		if rawDelay, hasDelay := fields["delayTicks"]; hasDelay {
			var delay int64
			if json.Unmarshal(rawDelay, &delay) != nil || delay < 1 || delay > maxSafeInteger {
				return errors.New("connection delayTicks must be a positive safe integer")
			}
		}
	}
	return nil
}

func validateFactoryPart(raw json.RawMessage) (string, error) {
	var part map[string]json.RawMessage
	if err := json.Unmarshal(raw, &part); err != nil {
		return "", errors.New("invalid part object")
	}
	var partType string
	if err := json.Unmarshal(part["type"], &partType); err != nil {
		return "", errors.New("part type must be a string")
	}

	var stringFields []string
	var integerFields []string
	switch partType {
	case "source":
		if !hasExactKeys(part, "type", "item", "quantityPerCycle", "intervalTicks") {
			return "", errors.New("invalid source part fields")
		}
		stringFields = []string{"item"}
		integerFields = []string{"quantityPerCycle", "intervalTicks"}
	case "processor":
		if !hasExactKeys(part, "type", "inputItem", "outputItem", "processingTicks", "scrapPercent") {
			return "", errors.New("invalid processor part fields")
		}
		stringFields = []string{"inputItem", "outputItem"}
		integerFields = []string{"processingTicks"}
		var scrapPercent float64
		if json.Unmarshal(part["scrapPercent"], &scrapPercent) != nil ||
			scrapPercent < 0 || scrapPercent > 100 {
			return "", errors.New("processor scrapPercent must be between 0 and 100")
		}
	case "buffer":
		if !hasExactKeys(part, "type", "item", "capacity", "initialStock") {
			return "", errors.New("invalid buffer part fields")
		}
		stringFields = []string{"item"}
		integerFields = []string{"capacity", "initialStock"}
	case "sink":
		if !hasExactKeys(part, "type", "item", "quantityPerCycle") {
			return "", errors.New("invalid sink part fields")
		}
		stringFields = []string{"item"}
		integerFields = []string{"quantityPerCycle"}
	default:
		return "", fmt.Errorf("unknown part type %q", partType)
	}

	for _, field := range stringFields {
		var value string
		if json.Unmarshal(part[field], &value) != nil || strings.TrimSpace(value) == "" {
			return "", fmt.Errorf("part %s must be a non-empty string", field)
		}
	}
	for _, field := range integerFields {
		var value int64
		if json.Unmarshal(part[field], &value) != nil || value < 0 || value > maxSafeInteger {
			return "", fmt.Errorf("part %s must be a non-negative safe integer", field)
		}
		if field != "initialStock" && value == 0 {
			return "", fmt.Errorf("part %s must be greater than zero", field)
		}
	}
	if partType == "buffer" {
		var capacity, initialStock int64
		_ = json.Unmarshal(part["capacity"], &capacity)
		_ = json.Unmarshal(part["initialStock"], &initialStock)
		if initialStock > capacity {
			return "", errors.New("buffer initialStock cannot exceed capacity")
		}
	}
	if partType == "processor" {
		var inputItem, outputItem string
		_ = json.Unmarshal(part["inputItem"], &inputItem)
		_ = json.Unmarshal(part["outputItem"], &outputItem)
		if strings.TrimSpace(inputItem) == strings.TrimSpace(outputItem) {
			return "", errors.New("processor inputItem and outputItem must differ")
		}
	}
	return partType, nil
}

func validateSchematic(model schematic) error {
	if model.SchemaVersion != "1.0" {
		return errors.New("Schematic schemaVersion must be 1.0.")
	}
	if model.Grid.Columns != 128 || model.Grid.Rows != 128 || model.Grid.CoordinateSystem != "zero-based" {
		return errors.New("Schematic grid must be 128 by 128 with zero-based coordinates.")
	}

	blockIDs := make(map[string]struct{}, len(model.Blocks))
	occupied := make(map[position]struct{}, len(model.Blocks))
	for _, item := range model.Blocks {
		if item.ID == "" || item.Name == "" {
			return errors.New("Each block must have a non-empty id and name.")
		}
		if item.Position.Column < 0 || item.Position.Column > 127 ||
			item.Position.Row < 0 || item.Position.Row > 127 {
			return errors.New("Block positions must be integers between 0 and 127.")
		}
		if item.Config.CapacityPerMinute < 0 {
			return errors.New("Block capacityPerMinute must be non-negative.")
		}
		if _, exists := blockIDs[item.ID]; exists {
			return errors.New("Block IDs must be unique.")
		}
		if _, exists := occupied[item.Position]; exists {
			return errors.New("Only one block may occupy each grid cell.")
		}
		blockIDs[item.ID] = struct{}{}
		occupied[item.Position] = struct{}{}
	}

	connectionIDs := make(map[string]struct{}, len(model.Connections))
	connectedPairs := make(map[string]struct{}, len(model.Connections))
	for index := range model.Connections {
		item := &model.Connections[index]
		if item.DelayTicks == 0 {
			item.DelayTicks = 1
		}
		if item.DelayTicks < 1 || item.DelayTicks > maxSafeInteger {
			return errors.New("Connection delayTicks must be a positive safe integer.")
		}
		if item.ID == "" {
			return errors.New("Each connection must have a non-empty id.")
		}
		if _, exists := connectionIDs[item.ID]; exists {
			return errors.New("Connection IDs must be unique.")
		}
		if item.From == "" || item.To == "" || item.From == item.To {
			return errors.New("Connections must have two distinct block endpoints.")
		}
		if _, exists := blockIDs[item.From]; !exists {
			return errors.New("Connection references an unknown source block.")
		}
		if _, exists := blockIDs[item.To]; !exists {
			return errors.New("Connection references an unknown destination block.")
		}

		endpoints := []string{item.From, item.To}
		sort.Strings(endpoints)
		pair := endpoints[0] + "\n" + endpoints[1]
		if _, exists := connectedPairs[pair]; exists {
			return errors.New("Duplicate connections between the same blocks are not allowed.")
		}
		connectionIDs[item.ID] = struct{}{}
		connectedPairs[pair] = struct{}{}
	}
	return nil
}

type cappedBuffer struct {
	buffer   bytes.Buffer
	limit    int
	exceeded bool
	onLimit  func()
}

func (b *cappedBuffer) Write(data []byte) (int, error) {
	remaining := b.limit - b.buffer.Len()
	if remaining <= 0 {
		b.exceeded = true
		if b.onLimit != nil {
			b.onLimit()
		}
		return len(data), nil
	}
	if len(data) > remaining {
		_, _ = b.buffer.Write(data[:remaining])
		b.exceeded = true
		if b.onLimit != nil {
			b.onLimit()
		}
		return len(data), nil
	}
	return b.buffer.Write(data)
}

func (s *server) execute(parent context.Context, payload []byte) ([]json.RawMessage, string, error) {
	ctx, cancel := context.WithTimeout(parent, s.timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, s.cliPath, "--layout-stdin")
	cmd.Stdin = bytes.NewReader(payload)
	output := &cappedBuffer{limit: maxOutputBytes, onLimit: cancel}
	stderr := &cappedBuffer{limit: maxErrorBytes}
	cmd.Stdout = output
	cmd.Stderr = stderr
	err := cmd.Run()
	errorOutput := strings.TrimSpace(stderr.buffer.String())

	if output.exceeded {
		return nil, errorOutput, errOutputTooLarge
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil, errorOutput, errors.New("simulator CLI exceeded the 120 second run limit")
	}
	if err != nil {
		return nil, errorOutput, err
	}

	events, err := parseEventStream(output.buffer.Bytes())
	if err != nil {
		return nil, errorOutput, err
	}
	return events, errorOutput, nil
}

func (s *server) executeVerification(parent context.Context, payload []byte) (string, string, error) {
	ctx, cancel := context.WithTimeout(parent, s.timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, s.cliPath, "--verify", "--layout-stdin")
	cmd.Stdin = bytes.NewReader(payload)
	output := &cappedBuffer{limit: maxOutputBytes, onLimit: cancel}
	stderr := &cappedBuffer{limit: maxErrorBytes}
	cmd.Stdout = output
	cmd.Stderr = stderr
	err := cmd.Run()
	errorOutput := strings.TrimSpace(stderr.buffer.String())

	if output.exceeded {
		return "", errorOutput, fmt.Errorf("verification output exceeded the %d MiB limit", maxOutputBytes>>20)
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return "", errorOutput, errors.New("verifier CLI exceeded the 120 second verification limit")
	}
	if err != nil {
		return "", errorOutput, err
	}
	return strings.TrimSpace(output.buffer.String()), errorOutput, nil
}

var eventPayloadKeys = map[string]map[string]string{
	"order_released":    {"order": "string", "product": "string", "quantity": "integer"},
	"order_completed":   {"order": "string", "quantity": "integer", "late": "boolean"},
	"order_cancelled":   {"order": "string"},
	"job_created":       {"job": "string", "order": "string", "quantity": "integer"},
	"job_moved":         {"job": "string", "from": "string", "to": "string"},
	"step_started":      {"job": "string", "step": "string", "resource": "string"},
	"step_finished":     {"job": "string", "step": "string", "resource": "string", "good": "integer", "scrap": "integer"},
	"step_interrupted":  {"id": "string", "step": "string", "resource": "string"},
	"resource_failed":   {"resource": "string"},
	"resource_repaired": {"resource": "string"},
	"resource_shift":    {"resource": "string", "on_shift": "boolean"},
	"stock_changed":     {"buffer": "string", "item": "string", "delta": "integer", "level": "integer"},
	"stock_out":         {"buffer": "string", "item": "string", "shortfall": "integer"},
	"day_snapshot":      {"buffers": "buffer_array", "resources": "resource_array", "jobs": "job_array"},
}

type simulationEvent struct {
	Sequence int64  `json:"seq"`
	Time     int64  `json:"time"`
	Type     string `json:"type"`
	Payload  any    `json:"payload"`
}

func generateDemoEvents(model schematic) ([]json.RawMessage, error) {
	blocks := make([]block, 0, len(model.Blocks))
	for _, item := range model.Blocks {
		if item.Config.Enabled {
			blocks = append(blocks, item)
		}
	}
	sort.Slice(blocks, func(i, j int) bool {
		if blocks[i].Position.Row != blocks[j].Position.Row {
			return blocks[i].Position.Row < blocks[j].Position.Row
		}
		if blocks[i].Position.Column != blocks[j].Position.Column {
			return blocks[i].Position.Column < blocks[j].Position.Column
		}
		return blocks[i].ID < blocks[j].ID
	})

	resources := make([]string, 0, len(blocks))
	for _, item := range blocks {
		resources = append(resources, item.Name)
	}
	if len(resources) == 0 {
		resources = []string{"Cutter", "Assembler", "Packer"}
	} else if len(resources) > 3 {
		resources = resources[:3]
	}

	resourceBlocks := make([]block, 0, len(resources))
	if len(blocks) > 0 {
		limit := len(blocks)
		if limit > 3 {
			limit = 3
		}
		resourceBlocks = append(resourceBlocks, blocks[:limit]...)
	}

	product := "widget"
	var quantity int64 = 3
	for _, item := range blocks {
		found := false
		for _, rawPart := range item.Config.Parts {
			var header struct {
				Type string `json:"type"`
			}
			if err := json.Unmarshal(rawPart, &header); err != nil || header.Type != "source" {
				continue
			}
			var source struct {
				Item             string `json:"item"`
				QuantityPerCycle int64  `json:"quantityPerCycle"`
			}
			if err := json.Unmarshal(rawPart, &source); err != nil {
				continue
			}
			if source.Item == "" || source.QuantityPerCycle <= 0 {
				continue
			}
			product = source.Item
			quantity = source.QuantityPerCycle
			found = true
			break
		}
		if found {
			break
		}
	}

	durations := make([]int64, len(resourceBlocks))
	for index, item := range resourceBlocks {
		durations[index] = 5
		for _, rawPart := range item.Config.Parts {
			var header struct {
				Type string `json:"type"`
			}
			if err := json.Unmarshal(rawPart, &header); err != nil || header.Type != "processor" {
				continue
			}
			var processor struct {
				ProcessingTicks int64 `json:"processingTicks"`
			}
			if err := json.Unmarshal(rawPart, &processor); err != nil {
				continue
			}
			if processor.ProcessingTicks > 0 {
				durations[index] = processor.ProcessingTicks
			}
			break
		}
	}

	travelFor := func(fromID, toID string) int64 {
		for _, conn := range model.Connections {
			if (conn.From == fromID && conn.To == toID) ||
				(conn.From == toID && conn.To == fromID) {
				if conn.DelayTicks <= 0 {
					return 1
				}
				return conn.DelayTicks
			}
		}
		return 2
	}

	type bufferInfo struct {
		buffer string
		item   string
	}
	var buffers []bufferInfo
	for _, item := range blocks {
		for _, rawPart := range item.Config.Parts {
			var header struct {
				Type string `json:"type"`
			}
			if err := json.Unmarshal(rawPart, &header); err != nil || header.Type != "buffer" {
				continue
			}
			var buf struct {
				Item string `json:"item"`
			}
			if err := json.Unmarshal(rawPart, &buf); err != nil || buf.Item == "" {
				continue
			}
			buffers = append(buffers, bufferInfo{buffer: item.Name, item: buf.Item})
			break
		}
	}
	initialBuffer, initialItem := "raw-materials", "metal-blank"
	finalBuffer, finalItem := "finished-goods", "widget"
	if len(buffers) > 0 {
		initialBuffer, initialItem = buffers[0].buffer, buffers[0].item
		finalBuffer, finalItem = buffers[len(buffers)-1].buffer, buffers[len(buffers)-1].item
	}

	records := make([]simulationEvent, 0, 5+len(resources)*3)
	appendEvent := func(eventTime int64, eventType string, payload any) {
		records = append(records, simulationEvent{
			Sequence: int64(len(records)),
			Time:     eventTime,
			Type:     eventType,
			Payload:  payload,
		})
	}

	appendEvent(0, "order_released", map[string]any{
		"order": "order-001", "product": product, "quantity": quantity,
	})
	appendEvent(0, "job_created", map[string]any{
		"job": "job-001", "order": "order-001", "quantity": quantity,
	})
	appendEvent(0, "stock_changed", map[string]any{
		"buffer": initialBuffer, "item": initialItem, "delta": -quantity, "level": 7,
	})

	currentTime := int64(2)
	for index, resource := range resources {
		var duration int64 = 5
		if index < len(durations) {
			duration = durations[index]
		}
		step := fmt.Sprintf("Process %d", index+1)
		startTime := currentTime
		finishTime := startTime + duration
		appendEvent(startTime, "step_started", map[string]any{
			"job": "job-001", "step": step, "resource": resource,
		})
		appendEvent(finishTime, "step_finished", map[string]any{
			"job": "job-001", "step": step, "resource": resource, "good": quantity, "scrap": 0,
		})
		if index+1 < len(resources) {
			moveTime := finishTime + 1
			appendEvent(moveTime, "job_moved", map[string]any{
				"job": "job-001", "from": resource, "to": resources[index+1],
			})
			var travel int64 = 2
			if index+1 < len(resourceBlocks) && index < len(resourceBlocks) {
				travel = travelFor(resourceBlocks[index].ID, resourceBlocks[index+1].ID)
			}
			currentTime = moveTime + travel
		} else {
			currentTime = finishTime
		}
	}

	endTime := currentTime
	appendEvent(endTime+1, "stock_changed", map[string]any{
		"buffer": finalBuffer, "item": finalItem, "delta": quantity, "level": quantity,
	})
	appendEvent(endTime+2, "order_completed", map[string]any{
		"order": "order-001", "quantity": quantity, "late": false,
	})

	events := make([]json.RawMessage, 0, len(records))
	for _, record := range records {
		encoded, err := json.Marshal(record)
		if err != nil {
			return nil, fmt.Errorf("encode demo event: %w", err)
		}
		events = append(events, encoded)
	}
	return events, nil
}

func parseEventStream(data []byte) ([]json.RawMessage, error) {
	events := make([]json.RawMessage, 0)
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 4096), maxOutputBytes)
	var previousSequence int64 = -1
	var previousTime int64
	lineNumber := 0

	for scanner.Scan() {
		lineNumber++
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var record map[string]json.RawMessage
		if err := json.Unmarshal(line, &record); err != nil {
			return nil, fmt.Errorf("invalid NDJSON on line %d", lineNumber)
		}
		if !hasExactKeys(record, "seq", "time", "type", "payload") {
			return nil, fmt.Errorf("invalid event envelope on line %d", lineNumber)
		}

		var sequence int64
		var eventTime int64
		var eventType string
		if json.Unmarshal(record["seq"], &sequence) != nil || sequence < 0 ||
			json.Unmarshal(record["time"], &eventTime) != nil ||
			json.Unmarshal(record["type"], &eventType) != nil {
			return nil, fmt.Errorf("invalid event metadata on line %d", lineNumber)
		}
		if sequence > maxSafeInteger || eventTime < -maxSafeInteger || eventTime > maxSafeInteger {
			return nil, fmt.Errorf("event metadata exceeds the safe integer range on line %d", lineNumber)
		}
		if sequence <= previousSequence {
			return nil, fmt.Errorf("event sequence is not increasing on line %d", lineNumber)
		}
		if len(events) > 0 && eventTime < previousTime {
			return nil, fmt.Errorf("event time is decreasing on line %d", lineNumber)
		}
		if err := validateEventPayload(eventType, record["payload"]); err != nil {
			return nil, fmt.Errorf("invalid event payload on line %d: %w", lineNumber, err)
		}

		previousSequence = sequence
		previousTime = eventTime
		events = append(events, append(json.RawMessage(nil), line...))
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("unable to read event stream: %w", err)
	}
	return events, nil
}

func validateEventPayload(eventType string, raw json.RawMessage) error {
	expected, exists := eventPayloadKeys[eventType]
	if !exists {
		return fmt.Errorf("unknown event type %q", eventType)
	}

	var payload map[string]json.RawMessage
	if err := json.Unmarshal(raw, &payload); err != nil || !hasExactMapKeys(payload, expected) {
		return errors.New("payload keys do not match event type")
	}
	for key, kind := range expected {
		switch kind {
		case "string":
			var value string
			if json.Unmarshal(payload[key], &value) != nil || value == "" {
				return fmt.Errorf("%s must be a non-empty string", key)
			}
		case "integer":
			var value int64
			if json.Unmarshal(payload[key], &value) != nil ||
				value < -maxSafeInteger || value > maxSafeInteger {
				return fmt.Errorf("%s must be a safe integer", key)
			}
		case "boolean":
			var value bool
			if json.Unmarshal(payload[key], &value) != nil {
				return fmt.Errorf("%s must be a boolean", key)
			}
		case "buffer_array":
			if err := validateSnapshotBuffers(payload[key]); err != nil {
				return err
			}
		case "resource_array":
			if err := validateSnapshotResources(payload[key]); err != nil {
				return err
			}
		case "job_array":
			if err := validateSnapshotJobs(payload[key]); err != nil {
				return err
			}
		}
	}
	return nil
}

// The day_snapshot composite kinds validate nested arrays strictly: exact
// entry keys, non-empty strings, safe-integer non-negative quantities,
// the resource status enum, and current_job always present as a
// non-empty string or JSON null. Any violation is a stream contract
// error (parse failure -> 500), never passed through to clients.
func validateSnapshotBuffers(raw json.RawMessage) error {
	entries, err := decodeEventArray(raw)
	if err != nil {
		return errors.New("buffers must be an array")
	}
	for _, entry := range entries {
		fields, err := decodeEventObject(entry)
		if err != nil || !hasExactKeys(fields, "buffer", "item", "quantity") {
			return errors.New("buffer entries must have exactly buffer, item, and quantity")
		}
		if _, ok := eventString(fields["buffer"]); !ok {
			return errors.New("buffer must be a non-empty string")
		}
		if _, ok := eventString(fields["item"]); !ok {
			return errors.New("item must be a non-empty string")
		}
		if _, ok := eventNonNegativeInteger(fields["quantity"]); !ok {
			return errors.New("buffer quantity must be a non-negative safe integer")
		}
	}
	return nil
}

func validateSnapshotResources(raw json.RawMessage) error {
	entries, err := decodeEventArray(raw)
	if err != nil {
		return errors.New("resources must be an array")
	}
	for _, entry := range entries {
		fields, err := decodeEventObject(entry)
		if err != nil || !hasExactKeys(fields, "resource", "status", "current_job") {
			return errors.New("resource entries must have exactly resource, status, and current_job")
		}
		if _, ok := eventString(fields["resource"]); !ok {
			return errors.New("resource must be a non-empty string")
		}
		status, ok := eventString(fields["status"])
		if !ok {
			return errors.New("status must be a non-empty string")
		}
		switch status {
		case "idle", "busy", "down", "off_shift":
		default:
			return fmt.Errorf("resource status %q is not supported", status)
		}
		currentJob := bytes.TrimSpace(fields["current_job"])
		if !bytes.Equal(currentJob, []byte("null")) {
			if _, ok := eventString(fields["current_job"]); !ok {
				return errors.New("current_job must be a non-empty string or null")
			}
		}
	}
	return nil
}

func validateSnapshotJobs(raw json.RawMessage) error {
	entries, err := decodeEventArray(raw)
	if err != nil {
		return errors.New("jobs must be an array")
	}
	for _, entry := range entries {
		fields, err := decodeEventObject(entry)
		if err != nil || !hasExactKeys(fields, "job", "order", "next_step", "location", "quantity") {
			return errors.New("job entries must have exactly job, order, next_step, location, and quantity")
		}
		for _, key := range []string{"job", "location"} {
			if _, ok := eventString(fields[key]); !ok {
				return fmt.Errorf("%s must be a non-empty string", key)
			}
		}
		// order and next_step are strings but may be empty: push-source
		// jobs in the real CLI snapshot carry "" for both.
		for _, key := range []string{"order", "next_step"} {
			if !eventStringAllowEmpty(fields[key]) {
				return fmt.Errorf("%s must be a string", key)
			}
		}
		if _, ok := eventNonNegativeInteger(fields["quantity"]); !ok {
			return errors.New("job quantity must be a non-negative safe integer")
		}
	}
	return nil
}

func decodeEventArray(raw json.RawMessage) ([]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return nil, errors.New("expected a JSON array")
	}
	var array []json.RawMessage
	if err := json.Unmarshal(trimmed, &array); err != nil {
		return nil, errors.New("expected a JSON array")
	}
	if array == nil {
		array = []json.RawMessage{}
	}
	return array, nil
}

func decodeEventObject(raw json.RawMessage) (map[string]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, errors.New("expected a JSON object")
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &object); err != nil || object == nil {
		return nil, errors.New("expected a JSON object")
	}
	return object, nil
}

func eventString(raw json.RawMessage) (string, bool) {
	var value string
	if json.Unmarshal(raw, &value) != nil || value == "" {
		return "", false
	}
	return value, true
}

func eventStringAllowEmpty(raw json.RawMessage) bool {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return false
	}
	var value string
	return json.Unmarshal(raw, &value) == nil
}

func eventNonNegativeInteger(raw json.RawMessage) (int64, bool) {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return 0, false
	}
	var value int64
	if json.Unmarshal(raw, &value) != nil || value < 0 || value > maxSafeInteger {
		return 0, false
	}
	return value, true
}

func hasExactKeys(value map[string]json.RawMessage, keys ...string) bool {
	if len(value) != len(keys) {
		return false
	}
	for _, key := range keys {
		if _, exists := value[key]; !exists {
			return false
		}
	}
	return true
}

func hasExactMapKeys(value map[string]json.RawMessage, expected map[string]string) bool {
	if len(value) != len(expected) {
		return false
	}
	for key := range expected {
		if _, exists := value[key]; !exists {
			return false
		}
	}
	return true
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
