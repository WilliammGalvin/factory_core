package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const validSchematicJSON = `{
  "schemaVersion": "1.0",
  "grid": {"columns": 128, "rows": 128, "coordinateSystem": "zero-based"},
  "blocks": [{
    "id": "source",
    "name": "Source",
    "position": {"column": 1, "row": 2},
    "config": {"capacityPerMinute": 60, "enabled": true, "parts": []}
  }],
  "connections": []
}`

func TestValidateSchematic(t *testing.T) {
	tests := []struct {
		name string
		json string
		ok   bool
	}{
		{name: "valid", json: validSchematicJSON, ok: true},
		{name: "legacy block config without parts", json: strings.Replace(validSchematicJSON, `, "parts": []`, "", 1), ok: true},
		{name: "missing required config", json: strings.Replace(validSchematicJSON, `"capacityPerMinute": 60, "enabled": true`, `"capacityPerMinute": 60`, 1)},
		{name: "unknown field", json: strings.Replace(validSchematicJSON, `"enabled": true`, `"enabled": true, "extra": 1`, 1)},
		{
			name: "null block array",
			json: `{"schemaVersion":"1.0","grid":{"columns":128,"rows":128,"coordinateSystem":"zero-based"},"blocks":null,"connections":[]}`,
		},
		{
			name: "duplicate block id",
			json: strings.Replace(
				validSchematicJSON,
				`  }],
  "connections"`,
				`  }, {
    "id": "source",
    "name": "Duplicate",
    "position": {"column": 2, "row": 2},
    "config": {"capacityPerMinute": 60, "enabled": true, "parts": []}
  }],
  "connections"`,
				1,
			),
		},
		{name: "negative capacity", json: strings.Replace(validSchematicJSON, `"capacityPerMinute": 60`, `"capacityPerMinute": -1`, 1)},
		{name: "unknown part type", json: strings.Replace(validSchematicJSON, `"parts": []`, `"parts": [{"type":"conveyor"}]`, 1)},
		{name: "valid multiple parts", json: strings.Replace(validSchematicJSON, `"parts": []`, `"parts": [{"type":"source","item":"metal-blank","quantityPerCycle":3,"intervalTicks":8},{"type":"processor","inputItem":"metal-blank","outputItem":"widget","processingTicks":5,"scrapPercent":0}]`, 1), ok: true},
		{name: "duplicate part type", json: strings.Replace(validSchematicJSON, `"parts": []`, `"parts": [{"type":"sink","item":"widget","quantityPerCycle":1},{"type":"sink","item":"widget","quantityPerCycle":2}]`, 1)},
		{name: "invalid buffer stock", json: strings.Replace(validSchematicJSON, `"parts": []`, `"parts": [{"type":"buffer","item":"widget","capacity":2,"initialStock":3}]`, 1)},
		{name: "processor cannot transform an item into itself", json: strings.Replace(validSchematicJSON, `"parts": []`, `"parts": [{"type":"processor","inputItem":"ore","outputItem":"ore","processingTicks":1,"scrapPercent":0}]`, 1)},
		{name: "zero connection delay", json: strings.Replace(validSchematicJSON, `"connections": []`, `"connections": [{"id":"wire-1","from":"source","to":"source","delayTicks":0}]`, 1)},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var model schematic
			fieldsErr := validateSchematicFields([]byte(test.json))
			decodeErr := decodeStrict([]byte(test.json), &model)
			var validationErr error
			if fieldsErr == nil && decodeErr == nil {
				validationErr = validateSchematic(model)
			}
			valid := fieldsErr == nil && decodeErr == nil && validationErr == nil
			if valid != test.ok {
				t.Fatalf("valid = %v, want %v (fields=%v decode=%v validation=%v)",
					valid, test.ok, fieldsErr, decodeErr, validationErr)
			}
		})
	}
}

func TestConnectionDelayIsParsed(t *testing.T) {
	input := strings.Replace(
		validSchematicJSON,
		`  }],
  "connections": []`,
		`  }, {
    "id": "destination",
    "name": "Destination",
    "position": {"column": 2, "row": 2},
    "config": {"capacityPerMinute": 60, "enabled": true, "parts": []}
  }],
  "connections": [{"id":"wire-1","from":"source","to":"destination","delayTicks":2}]`,
		1,
	)
	var model schematic
	if err := validateSchematicFields([]byte(input)); err != nil {
		t.Fatalf("validate legacy connection fields: %v", err)
	}
	if err := decodeStrict([]byte(input), &model); err != nil {
		t.Fatalf("decode legacy connection: %v", err)
	}
	if err := validateSchematic(model); err != nil {
		t.Fatalf("validate legacy connection: %v", err)
	}
	if model.Connections[0].DelayTicks != 2 {
		t.Fatalf("delay = %d, want 2", model.Connections[0].DelayTicks)
	}
}

func TestLegacyConnectionDelayDefaultsToOneTick(t *testing.T) {
	input := strings.Replace(
		validSchematicJSON,
		`  }],
  "connections": []`,
		`  }, {
    "id": "destination",
    "name": "Destination",
    "position": {"column": 2, "row": 2},
    "config": {"capacityPerMinute": 60, "enabled": true, "parts": []}
  }],
  "connections": [{"id":"wire-1","from":"source","to":"destination"}]`,
		1,
	)
	var model schematic
	if err := validateSchematicFields([]byte(input)); err != nil {
		t.Fatalf("validate legacy connection fields: %v", err)
	}
	if err := decodeStrict([]byte(input), &model); err != nil {
		t.Fatalf("decode legacy connection: %v", err)
	}
	if err := validateSchematic(model); err != nil {
		t.Fatalf("validate legacy connection: %v", err)
	}
	if model.Connections[0].DelayTicks != 1 {
		t.Fatalf("legacy delay = %d, want 1", model.Connections[0].DelayTicks)
	}
}

func TestParseEventStream(t *testing.T) {
	input := strings.Join([]string{
		`{"seq":0,"time":0,"type":"order_released","payload":{"order":"o-1","product":"i-1","quantity":2}}`,
		"",
		`{"seq":1,"time":3,"type":"stock_out","payload":{"buffer":"b-1","item":"i-1","shortfall":1}}`,
	}, "\n")
	events, err := parseEventStream([]byte(input))
	if err != nil {
		t.Fatalf("parse event stream: %v", err)
	}
	if len(events) != 2 {
		t.Fatalf("got %d events, want 2", len(events))
	}

	invalid := []string{
		`{"seq":0,"time":0,"type":"unknown","payload":{}}`,
		`{"seq":1,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}` + "\n" +
			`{"seq":1,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}`,
		`{"seq":0,"time":2,"type":"order_cancelled","payload":{"order":"o-1"}}` + "\n" +
			`{"seq":1,"time":1,"type":"order_cancelled","payload":{"order":"o-2"}}`,
		`{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1","extra":true}}`,
		`{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1"},"extra":true}`,
	}
	for _, record := range invalid {
		if _, err := parseEventStream([]byte(record)); err == nil {
			t.Errorf("parseEventStream(%q) succeeded, want error", record)
		}
	}
}

func TestRunHandlerInvokesCLIAndReturnsEvents(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
if [ "$1" != "--layout-stdin" ]; then
  echo "unexpected CLI arguments" >&2
  exit 2
fi
cat >/dev/null
printf '%s\n' '{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}'
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.run(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", response.Code, response.Body.String())
	}
	var result struct {
		Status string            `json:"status"`
		Source string            `json:"source"`
		Events []json.RawMessage `json:"events"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if result.Status != "completed" || result.Source != "simulator" || len(result.Events) != 1 {
		t.Fatalf("unexpected run result: %#v", result)
	}
}

func TestVerifyHandlerReturnsSuccessfulVerification(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
if [ "$1" != "--verify" ] || [ "$2" != "--layout-stdin" ]; then
  echo "unexpected CLI arguments" >&2
  exit 2
fi
cat >/dev/null
echo "Schematic verified."
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/verify",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.verify(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", response.Code, response.Body.String())
	}

	var result verificationResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode verification response: %v", err)
	}
	if !result.Valid || result.Message != "Schematic verified." {
		t.Fatalf("unexpected verification result: %#v", result)
	}
}

func TestVerifyHandlerReturnsVerifierDiagnostics(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo 'error: Add at least one enabled Source that produces material.' >&2
exit 1
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/verify",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.verify(response, request)
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("got status %d, want 422: %s", response.Code, response.Body.String())
	}

	var result verificationResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode verification response: %v", err)
	}
	if result.Valid || len(result.Errors) != 1 ||
		result.Errors[0] != "Add at least one enabled Source that produces material." {
		t.Fatalf("unexpected verification diagnostics: %#v", result)
	}
}

func TestRunHandlerReturns422WhenCLIExitsOne(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo 'error: x' >&2
exit 1
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("got status %d, want 422: %s", response.Code, response.Body.String())
	}

	var result verificationResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode run diagnostics response: %v", err)
	}
	if result.Valid || len(result.Errors) != 1 || result.Errors[0] != "x" {
		t.Fatalf("unexpected run diagnostics: %#v", result)
	}
}

func TestRunHandlerReturns500WhenCLIExitsWithOtherCodes(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo 'error: malformed schematic' >&2
exit 2
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("got status %d, want 500: %s", response.Code, response.Body.String())
	}
}

func TestRunHandlerGeneratesDemoEventsWhenCLIEmitsNone(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	if err := os.WriteFile(cliPath, []byte("#!/bin/sh\ncat >/dev/null\n"), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{cliPath: cliPath, timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.run(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("got status %d, want 200: %s", response.Code, response.Body.String())
	}
	var result struct {
		Status string            `json:"status"`
		Source string            `json:"source"`
		Events []json.RawMessage `json:"events"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if result.Status != "completed" || result.Source != "demo" || len(result.Events) < 7 {
		t.Fatalf("expected a completed demo run with a production cycle, got source=%q and %d events", result.Source, len(result.Events))
	}
	encoded := make([]byte, 0)
	for _, event := range result.Events {
		encoded = append(encoded, event...)
		encoded = append(encoded, '\n')
	}
	if _, err := parseEventStream(encoded); err != nil {
		t.Fatalf("generated events are invalid: %v", err)
	}
	if !strings.Contains(response.Body.String(), `"resource":"Source"`) {
		t.Fatalf("demo events should reference the submitted block: %s", response.Body.String())
	}
}

func TestCLIUnsetHealthzIsLivenessOnlyAndRunVerifyReturn503(t *testing.T) {
	api := &server{cliPath: "", timeout: time.Second}
	handler := newMux(api)

	health := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	healthResponse := httptest.NewRecorder()
	handler.ServeHTTP(healthResponse, health)
	if healthResponse.Code != http.StatusNoContent {
		t.Fatalf("GET /healthz got status %d, want 204 (liveness only, even with CLI unset): %s", healthResponse.Code, healthResponse.Body.String())
	}

	for _, path := range []string{"/api/v1/runs", "/api/v1/verify"} {
		request := httptest.NewRequest(http.MethodPost, path,
			strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusServiceUnavailable {
			t.Fatalf("POST %s with CLI unset got status %d, want 503: %s", path, response.Code, response.Body.String())
		}
	}
}

func TestGenerateDemoEventsUsesSampleMachinesWithoutEnabledBlocks(t *testing.T) {
	events, err := generateDemoEvents(schematic{})
	if err != nil {
		t.Fatalf("generate demo events: %v", err)
	}
	if len(events) != 13 {
		t.Fatalf("got %d demo events, want 13", len(events))
	}
	encoded := make([]byte, 0)
	for _, event := range events {
		encoded = append(encoded, event...)
		encoded = append(encoded, '\n')
	}
	if _, err := parseEventStream(encoded); err != nil {
		t.Fatalf("generated events are invalid: %v", err)
	}
	if !strings.Contains(string(encoded), `"resource":"Cutter"`) ||
		!strings.Contains(string(encoded), `"resource":"Assembler"`) ||
		!strings.Contains(string(encoded), `"resource":"Packer"`) {
		t.Fatalf("demo events should include the sample production line: %s", encoded)
	}
}

func TestGenerateDemoEventsReactsToSchematic(t *testing.T) {
	part := func(s string) json.RawMessage { return json.RawMessage(s) }
	schematicA := schematic{
		Blocks: []block{
			{
				ID:       "b1",
				Name:     "Mill",
				Position: position{Column: 0, Row: 0},
				Config: blockConfig{Enabled: true, Parts: []json.RawMessage{
					part(`{"type":"source","item":"ore","quantityPerCycle":2,"intervalTicks":4}`),
					part(`{"type":"processor","inputItem":"ore","outputItem":"blank","processingTicks":3,"scrapPercent":0}`),
				}},
			},
			{
				ID:       "b2",
				Name:     "Lathe",
				Position: position{Column: 1, Row: 0},
				Config: blockConfig{Enabled: true, Parts: []json.RawMessage{
					part(`{"type":"processor","inputItem":"blank","outputItem":"gear","processingTicks":4,"scrapPercent":0}`),
				}},
			},
			{
				ID:       "b3",
				Name:     "Store",
				Position: position{Column: 2, Row: 0},
				Config: blockConfig{Enabled: true, Parts: []json.RawMessage{
					part(`{"type":"buffer","item":"gear","capacity":10,"initialStock":0}`),
				}},
			},
		},
		Connections: []connection{
			{ID: "w1", From: "b1", To: "b2", DelayTicks: 6},
			{ID: "w2", From: "b2", To: "b3", DelayTicks: 7},
		},
	}
	schematicB := schematic{
		Blocks: []block{
			{
				ID:       "c1",
				Name:     "Furnace",
				Position: position{Column: 0, Row: 0},
				Config: blockConfig{Enabled: true, Parts: []json.RawMessage{
					part(`{"type":"source","item":"bolts","quantityPerCycle":7,"intervalTicks":5}`),
					part(`{"type":"processor","inputItem":"bolts","outputItem":"frame","processingTicks":11,"scrapPercent":0}`),
				}},
			},
			{
				ID:       "c2",
				Name:     "Press",
				Position: position{Column: 0, Row: 1},
				Config:   blockConfig{Enabled: true, Parts: []json.RawMessage{}},
			},
			{
				ID:       "c3",
				Name:     "Bench",
				Position: position{Column: 0, Row: 2},
				Config:   blockConfig{Enabled: true},
			},
		},
	}

	eventsA, err := generateDemoEvents(schematicA)
	if err != nil {
		t.Fatalf("generate demo events A: %v", err)
	}
	eventsB, err := generateDemoEvents(schematicB)
	if err != nil {
		t.Fatalf("generate demo events B: %v", err)
	}
	if len(eventsA) != 13 || len(eventsB) != 13 {
		t.Fatalf("got %d and %d demo events, want 13 and 13", len(eventsA), len(eventsB))
	}

	encodeAll := func(events []json.RawMessage) []byte {
		var out []byte
		for _, event := range events {
			out = append(out, event...)
			out = append(out, '\n')
		}
		return out
	}
	encodedA, encodedB := encodeAll(eventsA), encodeAll(eventsB)
	if _, err := parseEventStream(encodedA); err != nil {
		t.Fatalf("events A are invalid: %v", err)
	}
	if _, err := parseEventStream(encodedB); err != nil {
		t.Fatalf("events B are invalid: %v", err)
	}

	type decoded struct {
		Seq     int64          `json:"seq"`
		Time    int64          `json:"time"`
		Type    string         `json:"type"`
		Payload map[string]any `json:"payload"`
	}
	decode := func(t *testing.T, encoded []byte) []decoded {
		t.Helper()
		var out []decoded
		for _, line := range strings.Split(strings.TrimSpace(string(encoded)), "\n") {
			var record decoded
			if err := json.Unmarshal([]byte(line), &record); err != nil {
				t.Fatalf("decode event: %v", err)
			}
			out = append(out, record)
		}
		return out
	}
	recordsA, recordsB := decode(t, encodedA), decode(t, encodedB)
	times := func(records []decoded) []int64 {
		var out []int64
		for _, record := range records {
			out = append(out, record.Time)
		}
		return out
	}
	timesA, timesB := times(recordsA), times(recordsB)
	same := len(timesA) == len(timesB)
	if same {
		for i := range timesA {
			if timesA[i] != timesB[i] {
				same = false
				break
			}
		}
	}
	if same {
		t.Fatalf("different schematics produced identical event times %v", timesA)
	}

	for _, want := range []string{`"resource":"Mill"`, `"resource":"Lathe"`, `"product":"ore"`, `"buffer":"Store"`, `"item":"gear"`} {
		if !strings.Contains(string(encodedA), want) {
			t.Fatalf("events A should contain %s: %s", want, encodedA)
		}
	}
	for _, want := range []string{`"resource":"Furnace"`, `"resource":"Press"`, `"product":"bolts"`, `"buffer":"raw-materials"`, `"buffer":"finished-goods"`} {
		if !strings.Contains(string(encodedB), want) {
			t.Fatalf("events B should contain %s: %s", want, encodedB)
		}
	}
	if strings.Contains(string(encodedA), `"resource":"Furnace"`) ||
		strings.Contains(string(encodedB), `"resource":"Mill"`) {
		t.Fatalf("resources leaked across schematics")
	}

	durationOfFirstStep := func(records []decoded) int64 {
		var start, finish int64 = -1, -1
		for _, record := range records {
			if record.Type == "step_started" {
				if step, _ := record.Payload["step"].(string); step == "Process 1" {
					start = record.Time
				}
			}
			if record.Type == "step_finished" {
				if step, _ := record.Payload["step"].(string); step == "Process 1" {
					finish = record.Time
				}
			}
		}
		return finish - start
	}
	if got := durationOfFirstStep(recordsA); got != 3 {
		t.Fatalf("first step duration A = %d, want 3 (processor processingTicks)", got)
	}
	if got := durationOfFirstStep(recordsB); got != 11 {
		t.Fatalf("first step duration B = %d, want 11 (processor processingTicks)", got)
	}
}

func TestRunHandlerRejectsInvalidRequest(t *testing.T) {
	api := &server{cliPath: "/not/used"}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":{"schemaVersion":"1.0"}}`))
	response := httptest.NewRecorder()
	api.run(response, request)

	if response.Code != http.StatusBadRequest {
		t.Fatalf("got status %d, want 400: %s", response.Code, response.Body.String())
	}
}

// --- U8: scenario forwarding/validation, day_snapshot, size budget ---

const u8CaptureCLI = `#!/bin/sh
cat > "$U8_CAPTURE_FILE"
printf '%s\n' '{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}'
`

const u8HugeSchematicJSON = `{
  "schemaVersion": "1.0",
  "grid": {"columns": 128, "rows": 128, "coordinateSystem": "zero-based"},
  "blocks": [
    {"id": "source", "name": "Source", "position": {"column": 1, "row": 2},
     "config": {"capacityPerMinute": 60, "enabled": true, "parts": [
       {"type": "source", "item": "plate", "quantityPerCycle": 9007199254740991, "intervalTicks": 1}]}},
    {"id": "store", "name": "Store", "position": {"column": 2, "row": 2},
     "config": {"capacityPerMinute": 60, "enabled": true, "parts": [
       {"type": "buffer", "item": "plate", "capacity": 9007199254740991, "initialStock": 0},
       {"type": "sink", "item": "plate", "quantityPerCycle": 9007199254740991}]}}
  ],
  "connections": [{"id": "wire-1", "from": "source", "to": "store", "delayTicks": 1}]
}`

func writeU8FakeCLI(t *testing.T, script string) string {
	t.Helper()
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}
	return cliPath
}

func TestU8RunForwardsScenarioEnvelopeOnlyWhenPresent(t *testing.T) {
	dir := t.TempDir()
	capture := filepath.Join(dir, "stdin.json")
	t.Setenv("U8_CAPTURE_FILE", capture)
	api := &server{cliPath: writeU8FakeCLI(t, u8CaptureCLI), timeout: time.Second}

	scenario := `{"horizonDays":5,"warmupDays":1,"seed":7,` +
		`"orders":[{"id":"o-1","item":"plate","quantity":2,"releaseDay":0,"dueDay":4,"priority":3}],` +
		`"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":0,"endDay":5}]}]}`
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":`+scenario+`}`))
	response := httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("with scenario got status %d, want 200: %s", response.Code, response.Body.String())
	}
	captured, err := os.ReadFile(capture)
	if err != nil {
		t.Fatalf("read captured CLI stdin: %v", err)
	}
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(captured, &envelope); err != nil {
		t.Fatalf("decode captured stdin: %v (%s)", err, captured)
	}
	if _, ok := envelope["schematic"]; !ok {
		t.Fatalf("captured stdin should be an envelope with schematic: %s", captured)
	}
	rawScenario, ok := envelope["scenario"]
	if !ok {
		t.Fatalf("captured stdin should contain scenario: %s", captured)
	}
	var decodedScenario map[string]any
	if err := json.Unmarshal(rawScenario, &decodedScenario); err != nil {
		t.Fatalf("decode forwarded scenario: %v", err)
	}
	if decodedScenario["horizonDays"] != float64(5) || decodedScenario["seed"] != float64(7) {
		t.Fatalf("forwarded scenario mismatch: %s", rawScenario)
	}

	// Without a scenario, the CLI receives the bare schematic only.
	request = httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response = httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("without scenario got status %d, want 200: %s", response.Code, response.Body.String())
	}
	captured, err = os.ReadFile(capture)
	if err != nil {
		t.Fatalf("read captured CLI stdin: %v", err)
	}
	var bare map[string]json.RawMessage
	if err := json.Unmarshal(captured, &bare); err != nil {
		t.Fatalf("decode captured stdin: %v (%s)", err, captured)
	}
	if _, hasSchematic := bare["schematic"]; hasSchematic {
		t.Fatalf("bare schematic should not be enveloped: %s", captured)
	}
	if _, hasScenario := bare["scenario"]; hasScenario {
		t.Fatalf("bare schematic should not contain scenario: %s", captured)
	}
	if _, hasVersion := bare["schemaVersion"]; !hasVersion {
		t.Fatalf("bare schematic should carry schemaVersion: %s", captured)
	}
}

func TestU8VerifyIgnoresScenario(t *testing.T) {
	dir := t.TempDir()
	capture := filepath.Join(dir, "stdin.json")
	t.Setenv("U8_CAPTURE_FILE", capture)
	script := `#!/bin/sh
if [ "$1" != "--verify" ] || [ "$2" != "--layout-stdin" ]; then
  echo "unexpected CLI arguments" >&2
  exit 2
fi
cat > "$U8_CAPTURE_FILE"
echo "Schematic verified."
`
	api := &server{cliPath: writeU8FakeCLI(t, script), timeout: time.Second}
	// Even an invalid scenario is ignored by verify (schematic-only).
	request := httptest.NewRequest(http.MethodPost, "/api/v1/verify",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":{"horizonDays":0,"bogus":1}}`))
	response := httptest.NewRecorder()
	api.verify(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("verify with scenario got status %d, want 200: %s", response.Code, response.Body.String())
	}
	captured, err := os.ReadFile(capture)
	if err != nil {
		t.Fatalf("read captured CLI stdin: %v", err)
	}
	if strings.Contains(string(captured), "scenario") || strings.Contains(string(captured), "horizonDays") {
		t.Fatalf("verify payload must be schematic-only: %s", captured)
	}
	var bare map[string]json.RawMessage
	if err := json.Unmarshal(captured, &bare); err != nil {
		t.Fatalf("decode captured verify stdin: %v (%s)", err, captured)
	}
	if _, hasVersion := bare["schemaVersion"]; !hasVersion {
		t.Fatalf("verify payload should be the bare schematic: %s", captured)
	}
}

func TestU8ScenarioValidationRejectsInvalidScenarios(t *testing.T) {
	api := &server{cliPath: "/not/used", timeout: time.Second}
	cases := []struct {
		name     string
		scenario string
	}{
		{"horizonDays zero", `{"horizonDays":0}`},
		{"warmupDays >= horizonDays", `{"horizonDays":5,"warmupDays":5}`},
		{"negative warmupDays", `{"horizonDays":5,"warmupDays":-1}`},
		{"releaseDay >= horizonDays", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":5}]}`},
		{"dueDay before releaseDay", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":2,"dueDay":1}]}`},
		{"unknown scenario key", `{"horizonDays":5,"bogus":1}`},
		{"unknown calendar blockId", `{"horizonDays":5,"calendars":[{"blockId":"missing","periodDays":7,"windows":[{"startDay":0,"endDay":5}]}]}`},
		{"duplicate order id", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":0},{"id":"o1","item":"plate","quantity":1,"releaseDay":1}]}`},
		{"negative order quantity", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":-1,"releaseDay":0}]}`},
		{"zero order quantity", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":0,"releaseDay":0}]}`},
		{"empty order id", `{"horizonDays":5,"orders":[{"id":"","item":"plate","quantity":1,"releaseDay":0}]}`},
		{"unknown order key", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":0,"bogus":1}]}`},
		{"fractional horizonDays", `{"horizonDays":1.5}`},
		{"negative seed", `{"seed":-1}`},
		{"seed above safe integer", `{"seed":9007199254740992}`},
		{"window end not after start", `{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":3,"endDay":3}]}]}`},
		{"window end beyond periodDays", `{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":0,"endDay":8}]}]}`},
		{"periodDays zero", `{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":0,"windows":[]}]}`},
		{"unknown window key", `{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":0,"endDay":5,"bogus":1}]}]}`},
		{"null scenario", `null`},
		{"scenario not an object", `[1,2]`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
				strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":`+tc.scenario+`}`))
			response := httptest.NewRecorder()
			api.run(response, request)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("scenario %s got status %d, want 400: %s", tc.scenario, response.Code, response.Body.String())
			}
		})
	}
}

func TestU8DaySnapshotPayloadValidation(t *testing.T) {
	valid := `{"seq":0,"time":1,"type":"day_snapshot","payload":` +
		`{"buffers":[{"buffer":"b1","item":"plate","quantity":3}],` +
		`"resources":[{"resource":"r1","status":"busy","current_job":"job-1"},` +
		`{"resource":"r2","status":"idle","current_job":null}],` +
		`"jobs":[{"job":"job-1","order":"o1","next_step":"s1","location":"b1","quantity":1}]}}`
	events, err := parseEventStream([]byte(valid))
	if err != nil {
		t.Fatalf("valid day_snapshot rejected: %v", err)
	}
	if len(events) != 1 {
		t.Fatalf("got %d events, want 1", len(events))
	}
	empty := `{"seq":0,"time":1,"type":"day_snapshot","payload":{"buffers":[],"resources":[],"jobs":[]}}`
	if _, err := parseEventStream([]byte(empty)); err != nil {
		t.Fatalf("empty day_snapshot rejected: %v", err)
	}
	// Push-source jobs in the real CLI carry empty order/next_step.
	pushJob := `{"seq":0,"time":1,"type":"day_snapshot","payload":` +
		`{"buffers":[],"resources":[],"jobs":[{"job":"job-1","order":"","next_step":"","location":"source/out","quantity":1}]}}`
	if _, err := parseEventStream([]byte(pushJob)); err != nil {
		t.Fatalf("push-source job snapshot rejected: %v", err)
	}

	payload := func(mutated string) string {
		return `{"seq":0,"time":1,"type":"day_snapshot","payload":` + mutated + `}`
	}
	invalid := []string{
		payload(`{"buffers":[{"buffer":"b1","item":"plate","quantity":3,"extra":1}],"resources":[],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[{"resource":"r1","status":"working","current_job":null}],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[{"resource":"r1","status":"idle"}],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[{"resource":"r1","status":"idle","current_job":42}],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[{"resource":"r1","status":"idle","current_job":""}],"jobs":[]}`),
		payload(`{"buffers":[{"buffer":"b1","item":"plate","quantity":-1}],"resources":[],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[],"jobs":[{"job":"j1","order":"o1","next_step":"s1","location":"b1","quantity":-2}]}`),
		payload(`{"buffers":{},"resources":[],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[],"jobs":[],"extra":[]}`),
		payload(`{"buffers":[],"resources":[{"resource":"r1","status":"idle","current_job":null,"extra":1}],"jobs":[]}`),
		payload(`{"buffers":[],"resources":[],"jobs":[{"job":"j1","order":"o1","next_step":"s1","location":"b1"}]}`),
		payload(`{"buffers":[{"buffer":"b1","item":"plate","quantity":1.5}],"resources":[],"jobs":[]}`),
		payload(`{"buffers":null,"resources":[],"jobs":[]}`),
	}
	for _, record := range invalid {
		if _, err := parseEventStream([]byte(record)); err == nil {
			t.Errorf("parseEventStream(%q) succeeded, want error", record)
		}
	}
}

func TestU8PreflightEstimateRejectsHugeQuantitiesWithoutInvokingCLI(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "cli-invoked")
	t.Setenv("U8_MARKER_FILE", marker)
	script := `#!/bin/sh
touch "$U8_MARKER_FILE"
cat >/dev/null
printf '%s\n' '{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}'
`
	api := &server{cliPath: writeU8FakeCLI(t, script), timeout: time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+u8HugeSchematicJSON+`,"scenario":{"horizonDays":5}}`))
	response := httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("huge quantities got status %d, want 413: %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("CLI must not be invoked when pre-flight estimate exceeds budget (stat err=%v)", err)
	}
}

func TestU8OutputExceedanceReturns413(t *testing.T) {
	script := "#!/bin/sh\ncat >/dev/null\nhead -c 18000000 /dev/zero\n"
	api := &server{cliPath: writeU8FakeCLI(t, script), timeout: 30 * time.Second}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":{"horizonDays":1}}`))
	response := httptest.NewRecorder()
	api.run(response, request)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized simulator output got status %d, want 413: %s", response.Code, response.Body.String())
	}
}

func TestCORSMiddleware(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	})
	handler := corsMiddleware("http://localhost:3000", next)

	for _, path := range []string{"/api/v1/runs", "/api/v1/verify"} {
		preflight := httptest.NewRequest(http.MethodOptions, path, nil)
		preflight.Header.Set("Origin", "http://localhost:3000")
		preflight.Header.Set("Access-Control-Request-Method", "POST")
		preflightResponse := httptest.NewRecorder()
		handler.ServeHTTP(preflightResponse, preflight)
		if preflightResponse.Code != http.StatusNoContent {
			t.Fatalf("%s preflight got status %d, want 204", path, preflightResponse.Code)
		}
		if got := preflightResponse.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:3000" {
			t.Fatalf("%s preflight allowed origin = %q", path, got)
		}
	}

	disallowed := httptest.NewRequest(http.MethodPost, "/api/v1/runs", nil)
	disallowed.Header.Set("Origin", "http://untrusted.example")
	disallowedResponse := httptest.NewRecorder()
	handler.ServeHTTP(disallowedResponse, disallowed)
	if disallowedResponse.Code != http.StatusForbidden {
		t.Fatalf("disallowed origin got status %d, want 403", disallowedResponse.Code)
	}
}
