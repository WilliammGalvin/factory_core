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
	maxOutputBytes  = 1 << 20
	maxErrorBytes   = 16 << 10
	maxSafeInteger  = int64(1<<53 - 1)
	runTimeout      = 120 * time.Second
)

type runRequest struct {
	Schematic json.RawMessage `json:"schematic"`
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
	CapacityPerMinute float64 `json:"capacityPerMinute"`
	Enabled           bool    `json:"enabled"`
}

type connection struct {
	ID   string `json:"id"`
	From string `json:"from"`
	To   string `json:"to"`
}

type runResult struct {
	Status string            `json:"status"`
	Events []json.RawMessage `json:"events"`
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
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/v1/runs", api.run)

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

		if r.Method == http.MethodOptions && r.URL.Path == "/api/v1/runs" {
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

	body := http.MaxBytesReader(w, r.Body, maxRequestBytes)
	defer body.Close()
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	var request runRequest
	if err := decoder.Decode(&request); err != nil {
		var maxBytesError *http.MaxBytesError
		if errors.As(err, &maxBytesError) {
			writeError(w, http.StatusRequestEntityTooLarge, "Request body exceeds the 1 MB limit.")
			return
		}
		writeError(w, http.StatusBadRequest, "Request body must be valid JSON with a schematic.")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "Request body must contain exactly one JSON value.")
		return
	}
	if len(request.Schematic) == 0 || bytes.Equal(bytes.TrimSpace(request.Schematic), []byte("null")) {
		writeError(w, http.StatusBadRequest, "Request must include a schematic.")
		return
	}

	var model schematic
	if err := validateSchematicFields(request.Schematic); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return
	}
	if err := decodeStrict(request.Schematic, &model); err != nil {
		writeError(w, http.StatusBadRequest, "Schematic does not match the supported format.")
		return
	}
	if err := validateSchematic(model); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	payload, err := json.Marshal(model)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Unable to encode schematic for simulator.")
		return
	}

	events, stderr, err := s.execute(r.Context(), payload)
	if err != nil {
		log.Printf("Simulator run failed: %v; stderr: %s", err, stderr)
		writeError(w, http.StatusInternalServerError, simulatorError(err, stderr))
		return
	}

	writeJSON(w, http.StatusOK, runResult{Status: "completed", Events: events})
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
			!hasExactKeys(rawConfig, "capacityPerMinute", "enabled") {
			return errors.New("invalid block config")
		}
	}

	var connections []json.RawMessage
	if err := json.Unmarshal(root["connections"], &connections); err != nil || connections == nil {
		return errors.New("invalid connections array")
	}
	for _, rawConnection := range connections {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(rawConnection, &fields); err != nil ||
			!hasExactKeys(fields, "id", "from", "to") {
			return errors.New("invalid connection object")
		}
	}
	return nil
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
	for _, item := range model.Connections {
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
		return nil, errorOutput, errors.New("simulator output exceeded the 1 MB limit")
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
		}
	}
	return nil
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
