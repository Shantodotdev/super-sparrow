package httpserver

import (
	"net/http"
	"testing"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

func TestPersonalAPI(t *testing.T) {
	a := newAPITeam(t)
	task := map[string]any{
		"id": "t1", "title": "Book dentist", "notes": "", "completed_at": nil, "important": false, "priority": "",
		"list_id": "home", "due_date": "", "scheduled_date": "2026-12-16", "scheduled_start_minutes": 960,
		"estimated_minutes": 30, "subtasks": []any{},
	}
	change := map[string]any{
		"put_lists": []any{map[string]any{"id": "home", "name": "Home", "color": "#44ce91"}},
		"put_tasks": []any{task},
	}

	wantStatus(t, a.request(http.MethodPost, "/api/me/personal/changes", a.member, change), http.StatusNoContent)

	var mine store.PersonalWorkspace
	a.call(http.MethodGet, "/api/me/personal", a.member, nil, http.StatusOK, &mine)
	if len(mine.Tasks) != 1 || mine.Tasks[0].Title != "Book dentist" || *mine.Tasks[0].ScheduledStartMinutes != 960 || mine.Lists[0].Name != "Home" {
		t.Fatalf("workspace %+v", mine)
	}
	var owner store.PersonalWorkspace
	a.call(http.MethodGet, "/api/me/personal", a.owner, nil, http.StatusOK, &owner)
	if len(owner.Tasks) != 0 || owner.Tasks == nil {
		t.Fatalf("another account %+v", owner)
	}

	wantStatus(t, a.request(http.MethodGet, "/api/me/personal", a.agent, nil), http.StatusForbidden)
	wantStatus(t, a.request(http.MethodPost, "/api/me/personal/changes", a.agent, change), http.StatusForbidden)
	wantStatus(t, a.request(http.MethodGet, "/api/me/personal", "", nil), http.StatusUnauthorized)
	wantStatus(t, a.request(http.MethodPost, "/api/me/personal/changes", a.member, map[string]any{"owner_id": "other"}), http.StatusBadRequest)
}
