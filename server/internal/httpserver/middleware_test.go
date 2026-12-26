package httpserver

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCLILoginPathsKeepCodesOutOfLogsAndErrors(t *testing.T) {
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, nil))
	s := &server{logger: logger, mux: http.NewServeMux()}
	s.mux.HandleFunc("/api/", s.noSuchEndpoint)
	s.mux.HandleFunc("GET /api/auth/cli/requests/{code}", func(w http.ResponseWriter, r *http.Request) {
		s.writeError(w, r, errors.New("test error"))
	})
	s.mux.HandleFunc("POST /api/auth/cli/requests/{code}/approve", func(http.ResponseWriter, *http.Request) {
		panic("test panic")
	})
	handler := recoverPanics(logger, logRequests(logger, s.mux))

	const code = "BCDF-GHJK"
	for _, tc := range []struct {
		method, suffix string
		status         int
	}{
		{http.MethodGet, "", http.StatusInternalServerError},
		{http.MethodPost, "/approve", http.StatusInternalServerError},
		{http.MethodGet, "/approve", http.StatusMethodNotAllowed},
		{http.MethodGet, "/unknown", http.StatusNotFound},
	} {
		logs.Reset()
		req := httptest.NewRequest(tc.method, "/api/auth/cli/requests/"+code+tc.suffix, nil)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		wantStatus(t, response, tc.status)
		if strings.Contains(logs.String(), code) || strings.Contains(response.Body.String(), code) || !strings.Contains(logs.String(), "/api/auth/cli/requests/{code}") {
			t.Errorf("unexpected log or response for %s %s: %s %s", tc.method, tc.suffix, logs.String(), response.Body.String())
		}
	}
}
