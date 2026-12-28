// Collector receives combined access logs from a trusted web server.
// It forwards batches to NestJS over the private service network.
package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const maxBytes = 40 << 10

func collector(backend, key, internal string) http.Handler {
	mux := http.NewServeMux()
	client := &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	mux.HandleFunc("POST /v1/logs", func(w http.ResponseWriter, r *http.Request) {
		if len(key) < 32 || len(internal) < 32 || key == internal || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+key)) != 1 {
			http.Error(w, "unauthorized", 401)
			return
		}
		if strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]) != "text/plain" {
			http.Error(w, "expected text/plain", 415)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBytes))
		if err != nil {
			http.Error(w, "limit 40 KiB", 413)
			return
		}
		lines := strings.TrimSpace(string(body))
		if lines == "" || strings.Count(lines, "\n") >= 500 {
			http.Error(w, "expected 1-500 log lines", 400)
			return
		}
		payload, err := json.Marshal(map[string]string{"logText": lines})
		if err != nil || len(payload) > 96<<10 {
			http.Error(w, "batch too large", 413)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), "POST", strings.TrimRight(backend, "/")+"/streams/ingest", bytes.NewReader(payload))
		if err != nil {
			http.Error(w, "bad service configuration", 500)
			return
		}
		req.Header.Set("Authorization", "Bearer "+internal)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			http.Error(w, "ingestion unavailable", 502)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode == 400 {
			http.Error(w, "invalid access log batch", 400)
			return
		}
		if resp.StatusCode != 201 {
			http.Error(w, "ingestion unavailable", 502)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = io.Copy(w, io.LimitReader(resp.Body, 2048))
	})
	return mux
}

func main() {
	key, internal, backend := os.Getenv("GO_COLLECTOR_KEY"), os.Getenv("INGEST_SERVICE_KEY"), os.Getenv("BACKEND_URL")
	u, err := url.Parse(backend)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		log.Fatal("Set BACKEND_URL to the private NestJS origin")
	}
	if len(key) < 32 || len(internal) < 32 || key == internal {
		log.Fatal("Set two independent service keys of at least 32 bytes")
	}
	addr := os.Getenv("API_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	server := &http.Server{Addr: addr, Handler: collector(backend, key, internal), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 45 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServe())
}
