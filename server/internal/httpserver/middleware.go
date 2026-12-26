package httpserver

import (
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// Unwrap lets http.ResponseController reach the underlying writer, so event streams can flush.
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

// safeRequestPath keeps CLI sign-in codes out of logs and error responses, even for unmatched routes.
func safeRequestPath(r *http.Request) string {
	const requests = "/api/auth/cli/requests/"
	if strings.HasPrefix(r.URL.Path, requests) || strings.HasPrefix(path.Clean(r.URL.Path), requests) {
		return requests + "{code}"
	}
	return r.URL.Path
}

// logRequests logs one line per request with its method, path, status, and duration.
func logRequests(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		next.ServeHTTP(recorder, r)

		logger.InfoContext(r.Context(), "request",
			"method", r.Method,
			"path", safeRequestPath(r),
			"status", recorder.status,
			"duration_ms", time.Since(started).Milliseconds(),
		)
	})
}

// recoverPanics turns a panic in a handler into a logged error and a 500 response, so one bad
// request never stops the server.
func recoverPanics(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				logger.ErrorContext(r.Context(), "handler panicked", "path", safeRequestPath(r), "panic", recovered)
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal server error"})
			}
		}()

		next.ServeHTTP(w, r)
	})
}
