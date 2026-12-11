package simdomain

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
)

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

func ValidateEventPayload(eventType string, raw json.RawMessage) error {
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
				value < -MaxSafeInteger || value > MaxSafeInteger {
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
		if err != nil || !HasExactKeys(fields, "buffer", "item", "quantity") {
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
		if err != nil || !HasExactKeys(fields, "resource", "status", "current_job") {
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
		if err != nil || !HasExactKeys(fields, "job", "order", "next_step", "location", "quantity") {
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
	if json.Unmarshal(raw, &value) != nil || value < 0 || value > MaxSafeInteger {
		return 0, false
	}
	return value, true
}

func HasExactKeys(value map[string]json.RawMessage, keys ...string) bool {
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
