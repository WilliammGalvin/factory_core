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
    "config": {"capacityPerMinute": 60, "enabled": true}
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
    "config": {"capacityPerMinute": 60, "enabled": true}
  }],
  "connections"`,
				1,
			),
		},
		{name: "negative capacity", json: strings.Replace(validSchematicJSON, `"capacityPerMinute": 60`, `"capacityPerMinute": -1`, 1)},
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
		Events []json.RawMessage `json:"events"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if result.Status != "completed" || len(result.Events) != 1 {
		t.Fatalf("unexpected run result: %#v", result)
	}
}

func TestRunHandlerReturnsEmptyEventList(t *testing.T) {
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
	if !strings.Contains(response.Body.String(), `"events":[]`) {
		t.Fatalf("response must contain an empty event array: %s", response.Body.String())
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

func TestCORSMiddleware(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	})
	handler := corsMiddleware("http://localhost:3000", next)

	preflight := httptest.NewRequest(http.MethodOptions, "/api/v1/runs", nil)
	preflight.Header.Set("Origin", "http://localhost:3000")
	preflight.Header.Set("Access-Control-Request-Method", "POST")
	preflightResponse := httptest.NewRecorder()
	handler.ServeHTTP(preflightResponse, preflight)
	if preflightResponse.Code != http.StatusNoContent {
		t.Fatalf("preflight got status %d, want 204", preflightResponse.Code)
	}
	if got := preflightResponse.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:3000" {
		t.Fatalf("preflight allowed origin = %q", got)
	}

	disallowed := httptest.NewRequest(http.MethodPost, "/api/v1/runs", nil)
	disallowed.Header.Set("Origin", "http://untrusted.example")
	disallowedResponse := httptest.NewRecorder()
	handler.ServeHTTP(disallowedResponse, disallowed)
	if disallowedResponse.Code != http.StatusForbidden {
		t.Fatalf("disallowed origin got status %d, want 403", disallowedResponse.Code)
	}
}
