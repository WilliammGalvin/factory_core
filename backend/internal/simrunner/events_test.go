package simrunner

import (
	"strings"
	"testing"
)

func TestParseEventStream(t *testing.T) {
	input := strings.Join([]string{
		`{"seq":0,"time":0,"type":"order_released","payload":{"order":"o-1","product":"i-1","quantity":2}}`,
		"",
		`{"seq":1,"time":3,"type":"stock_out","payload":{"buffer":"b-1","item":"i-1","shortfall":1}}`,
	}, "\n")
	events, err := ParseEventStream([]byte(input))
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
		if _, err := ParseEventStream([]byte(record)); err == nil {
			t.Errorf("ParseEventStream(%q) succeeded, want error", record)
		}
	}
}

func TestU8DaySnapshotPayloadValidation(t *testing.T) {
	valid := `{"seq":0,"time":1,"type":"day_snapshot","payload":` +
		`{"buffers":[{"buffer":"b1","item":"plate","quantity":3}],` +
		`"resources":[{"resource":"r1","status":"busy","current_job":"job-1"},` +
		`{"resource":"r2","status":"idle","current_job":null}],` +
		`"jobs":[{"job":"job-1","order":"o1","next_step":"s1","location":"b1","quantity":1}]}}`
	events, err := ParseEventStream([]byte(valid))
	if err != nil {
		t.Fatalf("valid day_snapshot rejected: %v", err)
	}
	if len(events) != 1 {
		t.Fatalf("got %d events, want 1", len(events))
	}
	empty := `{"seq":0,"time":1,"type":"day_snapshot","payload":{"buffers":[],"resources":[],"jobs":[]}}`
	if _, err := ParseEventStream([]byte(empty)); err != nil {
		t.Fatalf("empty day_snapshot rejected: %v", err)
	}
	// Push-source jobs in the real CLI carry empty order/next_step.
	pushJob := `{"seq":0,"time":1,"type":"day_snapshot","payload":` +
		`{"buffers":[],"resources":[],"jobs":[{"job":"job-1","order":"","next_step":"","location":"source/out","quantity":1}]}}`
	if _, err := ParseEventStream([]byte(pushJob)); err != nil {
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
		if _, err := ParseEventStream([]byte(record)); err == nil {
			t.Errorf("ParseEventStream(%q) succeeded, want error", record)
		}
	}
}
