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

	"factory_core/backend/internal/simdomain"
	"factory_core/backend/internal/simrunner"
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

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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
echo '{"severity":"error","path":"$.blocks","message":"Add at least one enabled Source that produces material."}' >&2
exit 1
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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
		result.Errors[0].Severity != "error" || result.Errors[0].Path != "$.blocks" ||
		result.Errors[0].Message != "Add at least one enabled Source that produces material." ||
		result.Errors[0].BlockID != nil {
		t.Fatalf("unexpected verification diagnostics: %#v", result)
	}
}

func TestRunHandlerReturns422WhenCLIExitsOne(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo '{"severity":"error","path":"$.blocks[1]","message":"Destination \"Destination\" cannot be reached with its configured item.","blockId":"destination"}' >&2
exit 1
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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
	if result.Valid || len(result.Errors) != 1 || result.Errors[0].Severity != "error" ||
		result.Errors[0].Path != "$.blocks[1]" ||
		result.Errors[0].Message != "Destination \"Destination\" cannot be reached with its configured item." ||
		result.Errors[0].BlockID == nil || *result.Errors[0].BlockID != "destination" {
		t.Fatalf("unexpected run diagnostics: %#v", result)
	}
}

func TestRunHandlerReturns422WhenCLIExitsTwoWithStructuredDiagnostics(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo '{"severity":"error","path":"$.scenario.calendars[0].blockId","message":"calendar block \"source\" has no compiled processor resource \"source/resource\"","blockId":"source"}' >&2
exit 2
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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
	if result.Valid || len(result.Errors) != 1 ||
		result.Errors[0].Path != "$.scenario.calendars[0].blockId" ||
		result.Errors[0].BlockID == nil || *result.Errors[0].BlockID != "source" {
		t.Fatalf("unexpected run diagnostics: %#v", result)
	}
}

func TestVerifyHandlerReturns422WhenCLIExitsTwoWithStructuredDiagnostics(t *testing.T) {
	cliPath := filepath.Join(t.TempDir(), "factory-cli")
	script := `#!/bin/sh
cat >/dev/null
echo '{"severity":"error","path":"$.blocks[0].config.parts","message":"block \"source\" processor processingTicks must be positive"}' >&2
exit 2
`
	if err := os.WriteFile(cliPath, []byte(script), 0o700); err != nil {
		t.Fatalf("write fake CLI: %v", err)
	}

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/verify",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`}`))
	response := httptest.NewRecorder()
	api.verify(response, request)
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("got status %d, want 422: %s", response.Code, response.Body.String())
	}

	var result verificationResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode verify diagnostics response: %v", err)
	}
	if result.Valid || len(result.Errors) != 1 ||
		result.Errors[0].Message != "block \"source\" processor processingTicks must be positive" {
		t.Fatalf("unexpected verify diagnostics: %#v", result)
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

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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

	api := &server{runner: simrunner.NewRunner(cliPath, time.Second)}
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
	if _, err := simrunner.ParseEventStream(encoded); err != nil {
		t.Fatalf("generated events are invalid: %v", err)
	}
	if !strings.Contains(response.Body.String(), `"resource":"Source"`) {
		t.Fatalf("demo events should reference the submitted block: %s", response.Body.String())
	}
}

func TestCLIUnsetHealthzIsLivenessOnlyAndRunVerifyReturn503(t *testing.T) {
	api := &server{runner: simrunner.NewRunner("", time.Second)}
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

func TestRunHandlerRejectsInvalidRequest(t *testing.T) {
	api := &server{runner: simrunner.NewRunner("/not/used", 0)}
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

const u8ProcessorSchematicJSON = `{
  "schemaVersion": "1.0",
  "grid": {"columns": 128, "rows": 128, "coordinateSystem": "zero-based"},
  "blocks": [
    {"id": "source", "name": "Source", "position": {"column": 1, "row": 2},
     "config": {"capacityPerMinute": 60, "enabled": true, "parts": [
       {"type": "source", "item": "plate", "quantityPerCycle": 1, "intervalTicks": 1}]}},
    {"id": "assembler", "name": "Assembler", "position": {"column": 2, "row": 2},
     "config": {"capacityPerMinute": 60, "enabled": true, "parts": [
       {"type": "processor", "inputItem": "plate", "outputItem": "widget", "processingTicks": 1, "scrapPercent": 0}]}}
  ],
  "connections": [{"id": "wire-1", "from": "source", "to": "assembler", "delayTicks": 1}]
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
	api := &server{runner: simrunner.NewRunner(writeU8FakeCLI(t, u8CaptureCLI), time.Second)}

	scenario := `{"horizonDays":5,"warmupDays":1,"seed":7,` +
		`"orders":[{"id":"o-1","item":"plate","quantity":2,"releaseDay":0,"dueDay":4,"priority":3}],` +
		`"calendars":[{"blockId":"assembler","periodDays":7,"windows":[{"startDay":0,"endDay":5}]}]}`
	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs",
		strings.NewReader(`{"schematic":`+u8ProcessorSchematicJSON+`,"scenario":`+scenario+`}`))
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
	api := &server{runner: simrunner.NewRunner(writeU8FakeCLI(t, script), time.Second)}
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
	api := &server{runner: simrunner.NewRunner("/not/used", time.Second)}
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
		{"priority above int32", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":0,"priority":2147483648}]}`},
		{"priority below int32", `{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":0,"priority":-2147483649}]}`},
		{"calendar on source-only block", `{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":0,"endDay":5}]}]}`},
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

func TestU8PreflightEstimateRejectsHugeQuantitiesWithoutInvokingCLI(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "cli-invoked")
	t.Setenv("U8_MARKER_FILE", marker)
	script := `#!/bin/sh
touch "$U8_MARKER_FILE"
cat >/dev/null
printf '%s\n' '{"seq":0,"time":0,"type":"order_cancelled","payload":{"order":"o-1"}}'
`
	api := &server{runner: simrunner.NewRunner(writeU8FakeCLI(t, script), time.Second)}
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
	api := &server{runner: simrunner.NewRunner(writeU8FakeCLI(t, script), 30*time.Second)}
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

	for _, path := range []string{"/api/v1/runs", "/api/v1/runs/estimate", "/api/v1/verify"} {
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
		if got := preflightResponse.Header().Get("Access-Control-Allow-Methods"); !strings.Contains(got, "POST") {
			t.Fatalf("%s preflight allow-methods = %q, want POST allowed", path, got)
		}
		if got := preflightResponse.Header().Get("Access-Control-Allow-Headers"); !strings.Contains(got, "Content-Type") {
			t.Fatalf("%s preflight allow-headers = %q, want Content-Type allowed", path, got)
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

// --- U8 (frontend overhaul): estimate endpoint, alignment ---

func decodeSchematicForEstimate(t *testing.T, raw string) simdomain.Schematic {
	t.Helper()
	var model simdomain.Schematic
	if err := simdomain.ValidateSchematicFields([]byte(raw)); err != nil {
		t.Fatalf("validate schematic fields: %v", err)
	}
	if err := simdomain.DecodeStrict([]byte(raw), &model); err != nil {
		t.Fatalf("decode schematic: %v", err)
	}
	if err := simdomain.ValidateSchematic(model); err != nil {
		t.Fatalf("validate schematic: %v", err)
	}
	return model
}

func TestEstimateHandlerMatchesEstimatorWithoutCLI(t *testing.T) {
	// Unconfigured runner: estimate is pure Go, so it must still answer.
	api := &server{runner: simrunner.NewRunner("", time.Second)}
	handler := newMux(api)

	model := decodeSchematicForEstimate(t, validSchematicJSON)
	scen := simdomain.DefaultScenario()
	scen.HorizonDays = 5
	want := simrunner.EstimateOutputBytes(model, scen)

	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs/estimate",
		strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":{"horizonDays":5}}`))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("estimate got status %d, want 200: %s", response.Code, response.Body.String())
	}
	var result estimateResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode estimate response: %v", err)
	}
	if result.EstimatedBytes != want {
		t.Fatalf("estimatedBytes = %d, want EstimateOutputBytes = %d", result.EstimatedBytes, want)
	}
	if result.BudgetBytes != simrunner.MaxOutputBytes {
		t.Fatalf("budgetBytes = %d, want %d", result.BudgetBytes, simrunner.MaxOutputBytes)
	}
}

func TestEstimateHandlerHugeQuantitiesExceedBudget(t *testing.T) {
	api := &server{runner: simrunner.NewRunner("", time.Second)}
	model := decodeSchematicForEstimate(t, u8HugeSchematicJSON)
	scen := simdomain.DefaultScenario()
	scen.HorizonDays = 5
	want := simrunner.EstimateOutputBytes(model, scen)
	if want <= simrunner.MaxOutputBytes {
		t.Fatalf("fixture estimate %d should exceed budget %d", want, simrunner.MaxOutputBytes)
	}

	request := httptest.NewRequest(http.MethodPost, "/api/v1/runs/estimate",
		strings.NewReader(`{"schematic":`+u8HugeSchematicJSON+`,"scenario":{"horizonDays":5}}`))
	response := httptest.NewRecorder()
	api.estimate(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("huge estimate got status %d, want 200: %s", response.Code, response.Body.String())
	}
	var result estimateResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode estimate response: %v", err)
	}
	if result.EstimatedBytes != want || result.EstimatedBytes <= result.BudgetBytes {
		t.Fatalf("unexpected huge estimate: %#v, want estimatedBytes=%d over budget", result, want)
	}
}

func TestEstimateHandlerRejectsInvalidScenario(t *testing.T) {
	api := &server{runner: simrunner.NewRunner("", time.Second)}
	for _, scenario := range []string{
		`{"horizonDays":5,"orders":[{"id":"o1","item":"plate","quantity":1,"releaseDay":0,"priority":2147483648}]}`,
		`{"horizonDays":5,"calendars":[{"blockId":"source","periodDays":7,"windows":[{"startDay":0,"endDay":5}]}]}`,
		`{"horizonDays":0}`,
	} {
		request := httptest.NewRequest(http.MethodPost, "/api/v1/runs/estimate",
			strings.NewReader(`{"schematic":`+validSchematicJSON+`,"scenario":`+scenario+`}`))
		response := httptest.NewRecorder()
		api.estimate(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("estimate scenario %s got status %d, want 400: %s", scenario, response.Code, response.Body.String())
		}
	}
}
