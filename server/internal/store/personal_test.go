package store

import (
	"strings"
	"testing"
	"time"
)

func personalTask(id, list string) PersonalTask {
	return PersonalTask{ID: id, Title: "Write the spec", ListID: list, EstimatedMinutes: 30}
}

func TestPersonalTasksArePrivateToTheirOwner(t *testing.T) {
	tm := newTeam(t)
	start := 570
	done := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	task := personalTask("t1", "work")
	task.Notes, task.Priority, task.Important = "Notes", "high", true
	task.DueDate, task.ScheduledDate, task.ScheduledStartMinutes = "2026-12-20", "2026-12-16", &start
	task.CompletedAt = &done
	task.Subtasks = []PersonalSubtask{{ID: "s1", Title: " Outline ", Done: true}}

	change := PersonalChanges{PutLists: []PersonalList{{ID: "work", Name: "Work", Color: "#5379ff"}}, PutTasks: []PersonalTask{task}}
	if err := tm.store.ApplyPersonalChanges(tm.ctx, tm.member, change); err != nil {
		t.Fatal(err)
	}

	mine := got(tm.store.GetPersonalWorkspace(tm.ctx, tm.member)).must(t)
	if len(mine.Lists) != 1 || len(mine.Tasks) != 1 {
		t.Fatalf("workspace %+v", mine)
	}
	saved := mine.Tasks[0]
	if saved.ListID != "work" || saved.DueDate != "2026-12-20" || *saved.ScheduledStartMinutes != 570 ||
		!saved.CompletedAt.Equal(done) || saved.Subtasks[0].Title != "Outline" || saved.CreatedAt.IsZero() {
		t.Fatalf("saved %+v", saved)
	}
	if other := got(tm.store.GetPersonalWorkspace(tm.ctx, tm.owner)).must(t); len(other.Tasks) != 0 || len(other.Lists) != 0 {
		t.Fatalf("an owner of the team read someone's personal tasks: %+v", other)
	}

	// Personal changes are audited but never appear in a feed, even one that asks for them.
	for _, event := range got(tm.store.ListEvents(tm.ctx, EventFilter{ActorID: tm.member.ActorID, Limit: MaximumPageLimit})).must(t) {
		if strings.HasPrefix(event.Kind, "personal.") {
			t.Fatalf("a personal event reached the event feed: %+v", event)
		}
	}
	var audited int
	if err := tm.store.db.QueryRowContext(tm.ctx, `SELECT count(*) FROM events WHERE kind LIKE 'personal.%' AND actor_id = ?`, tm.member.ActorID).Scan(&audited); err != nil || audited != 2 {
		t.Fatalf("audited %d, %v", audited, err)
	}

	// Another person using the same IDs gets their own records and cannot delete these.
	if err := tm.store.ApplyPersonalChanges(tm.ctx, tm.owner, PersonalChanges{DeleteTasks: []string{"t1"}, DeleteLists: []string{"work"}}); err != nil {
		t.Fatal(err)
	}
	if mine = got(tm.store.GetPersonalWorkspace(tm.ctx, tm.member)).must(t); len(mine.Tasks) != 1 || mine.Tasks[0].ListID != "work" {
		t.Fatalf("another person changed them: %+v", mine)
	}

	if err := tm.store.ApplyPersonalChanges(tm.ctx, tm.member, PersonalChanges{DeleteLists: []string{"work"}}); err != nil {
		t.Fatal(err)
	}
	if mine = got(tm.store.GetPersonalWorkspace(tm.ctx, tm.member)).must(t); len(mine.Lists) != 0 || mine.Tasks[0].ListID != "inbox" {
		t.Fatalf("after deleting the list: %+v", mine)
	}
}

func TestPersonalChangesRefuseAgentsAndInvalidInputAtomically(t *testing.T) {
	tm := newTeam(t)
	valid := personalTask("t1", "inbox")

	wantErr(t, tm.store.ApplyPersonalChanges(tm.ctx, tm.agent, PersonalChanges{PutTasks: []PersonalTask{valid}}), ErrForbidden)
	_, err := tm.store.GetPersonalWorkspace(tm.ctx, tm.agent)
	wantErr(t, err, ErrForbidden)
	wantInvalid(t, tm.store.ApplyPersonalChanges(tm.ctx, tm.member, PersonalChanges{}), "changes")

	cases := map[string]func(*PersonalTask){
		"put_tasks.id":                      func(task *PersonalTask) { task.ID = "a b" },
		"put_tasks.title":                   func(task *PersonalTask) { task.Title = "  " },
		"put_tasks.notes":                   func(task *PersonalTask) { task.Notes = strings.Repeat("a", maxCommentLength+1) },
		"put_tasks.priority":                func(task *PersonalTask) { task.Priority = "top" },
		"put_tasks.due_date":                func(task *PersonalTask) { task.DueDate = "2026-02-30" },
		"put_tasks.scheduled_start_minutes": func(task *PersonalTask) { minutes := 1440; task.ScheduledStartMinutes = &minutes },
		"put_tasks.estimated_minutes":       func(task *PersonalTask) { task.EstimatedMinutes = 0 },
		"put_tasks.subtasks.id": func(task *PersonalTask) {
			task.Subtasks = []PersonalSubtask{{ID: "a", Title: "x"}, {ID: "a", Title: "y"}}
		},
		"put_tasks.list_id": func(task *PersonalTask) { task.ListID = "missing" },
	}
	for field, breakIt := range cases {
		bad := personalTask("t2", "inbox")
		breakIt(&bad)
		// The valid task in the same change must not be saved either.
		wantInvalid(t, tm.store.ApplyPersonalChanges(tm.ctx, tm.member, PersonalChanges{PutTasks: []PersonalTask{valid, bad}}), field)
	}
	if mine := got(tm.store.GetPersonalWorkspace(tm.ctx, tm.member)).must(t); len(mine.Tasks) != 0 {
		t.Fatalf("a rejected change was saved: %+v", mine)
	}
}
