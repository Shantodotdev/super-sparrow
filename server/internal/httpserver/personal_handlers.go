package httpserver

import (
	"net/http"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// personalWorkspace returns only the caller's own personal lists and tasks.
func (s *server) personalWorkspace(w http.ResponseWriter, r *http.Request) error {
	workspace, err := s.store.GetPersonalWorkspace(r.Context(), identityFrom(r.Context()).caller())
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, workspace)
	return nil
}

// changePersonalWorkspace applies one atomic edit of the caller's own tracker.
func (s *server) changePersonalWorkspace(w http.ResponseWriter, r *http.Request) error {
	var changes store.PersonalChanges
	if err := decodeJSON(w, r, &changes); err != nil {
		return err
	}
	if err := s.store.ApplyPersonalChanges(r.Context(), identityFrom(r.Context()).caller(), changes); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
