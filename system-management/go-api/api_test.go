package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCollector(t *testing.T) {
	external, internal := strings.Repeat("a", 32), strings.Repeat("b", 32)
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+internal || r.URL.Path != "/streams/ingest" {
			t.Error("wrong service key or route")
		}
		var data map[string]string
		if json.NewDecoder(r.Body).Decode(&data) != nil || data["logText"] != "access line" {
			t.Error("unexpected batch")
		}
		w.WriteHeader(201)
	}))
	defer backend.Close()
	handler := collector(backend.URL, external, internal)
	for _, c := range []struct {
		key, body string
		code      int
	}{
		{external, "access line", 201}, {internal, "access line", 401}, {"", "", 401}, {external, " ", 400}, {external, strings.Repeat("a", maxBytes+1), 413}, {external, strings.Repeat("a\n", 501), 400},
	} {
		r := httptest.NewRequest("POST", "/v1/logs", strings.NewReader(c.body))
		r.Header.Set("Authorization", "Bearer "+c.key)
		r.Header.Set("Content-Type", "text/plain")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != c.code {
			t.Errorf("got %d, want %d", w.Code, c.code)
		}
	}
}
