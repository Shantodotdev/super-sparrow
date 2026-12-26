package cli

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
)

// blockedTransport holds requests until the test lets them finish.
type blockedTransport struct {
	started chan struct{}
	release chan struct{}
}

func (b blockedTransport) RoundTrip(*http.Request) (*http.Response, error) {
	b.started <- struct{}{}
	<-b.release
	return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody}, nil
}

func TestMCPBridgeBoundsConcurrentRequests(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const total = 3 * maxMCPRequests
		transport := blockedTransport{make(chan struct{}, total), make(chan struct{})}
		base, _ := url.Parse("https://example.test")
		c := newClient(base, "", "", "")
		c.http.Transport = transport
		r := runner{conn: &connection{kind: authToken}, client: c, stdin: strings.NewReader(strings.Repeat("{}\n", total)), out: io.Discard}
		done := make(chan error, 1)
		go func() { done <- r.serveMCP(context.Background(), nil) }()
		synctest.Wait()
		if got := len(transport.started); got != maxMCPRequests {
			t.Errorf("started %d requests while blocked, want %d", got, maxMCPRequests)
		}
		close(transport.release)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if got := len(transport.started); got != total {
			t.Errorf("forwarded %d requests, want %d", got, total)
		}
	})
}

func TestMCPMessageSizeExcludesDelimiterAndChecksEOF(t *testing.T) {
	limit := strings.Repeat("a", maxMCPMessage)
	reader := bufio.NewReader(strings.NewReader(limit + "\n" + limit + "b"))
	if line, err := readMessage(reader); err != nil || string(line) != limit {
		t.Fatalf("at limit: %d bytes, %v", len(line), err)
	}
	if _, err := readMessage(reader); !errors.Is(err, errMessageTooLarge) {
		t.Fatalf("oversized final message: %v", err)
	}
	if _, err := readMessage(reader); !errors.Is(err, io.EOF) {
		t.Fatalf("after final message: %v", err)
	}
}
