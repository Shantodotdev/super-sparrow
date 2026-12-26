package httpserver

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

func TestDecodeJSONRequiresOneCompleteObject(t *testing.T) {
	for _, body := range []string{"null", "{}}", "{}]", "{} {}", "{}" + strings.Repeat(" ", maxBodyBytes)} {
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		var validation *store.ValidationError
		err := decodeJSON(httptest.NewRecorder(), r, &struct{}{})
		if !errors.As(err, &validation) || validation.Field != "body" {
			t.Errorf("body %.8q (%d bytes) returned %v", body, len(body), err)
		}
	}

	var dst struct {
		Name string `json:"name"`
	}
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"Olive"}  `))
	if err := decodeJSON(httptest.NewRecorder(), r, &dst); err != nil || dst.Name != "Olive" {
		t.Fatalf("decoded %+v, error %v", dst, err)
	}
}
