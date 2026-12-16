package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	// personalInbox is the list ID of a task that is in no stored list.
	personalInbox = "inbox"

	maxPersonalTitle    = 300
	maxPersonalListName = 80
	maxPersonalSubtasks = 100
	maxPersonalChanges  = 500

	eventPersonalTaskSaved   = "personal.task_saved"
	eventPersonalTaskDeleted = "personal.task_deleted"
	eventPersonalListSaved   = "personal.list_saved"
	eventPersonalListDeleted = "personal.list_deleted"
)

var personalIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// PersonalList is one of a person's private task lists.
type PersonalList struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

// PersonalSubtask is one step of a personal task.
type PersonalSubtask struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Done  bool   `json:"done"`
}

// PersonalTask is one private task. Dates are YYYY-MM-DD in the person's own calendar; an empty
// date is unset. ListID is "inbox" for a task in no list.
type PersonalTask struct {
	ID                    string            `json:"id"`
	Title                 string            `json:"title"`
	Notes                 string            `json:"notes"`
	CompletedAt           *time.Time        `json:"completed_at"`
	Important             bool              `json:"important"`
	Priority              string            `json:"priority"`
	ListID                string            `json:"list_id"`
	DueDate               string            `json:"due_date"`
	ScheduledDate         string            `json:"scheduled_date"`
	ScheduledStartMinutes *int              `json:"scheduled_start_minutes"`
	EstimatedMinutes      int               `json:"estimated_minutes"`
	Subtasks              []PersonalSubtask `json:"subtasks"`
	CreatedAt             time.Time         `json:"created_at"`
	UpdatedAt             time.Time         `json:"updated_at"`
}

// PersonalWorkspace is everything a person keeps in their personal tracker.
type PersonalWorkspace struct {
	Lists []PersonalList `json:"lists"`
	Tasks []PersonalTask `json:"tasks"`
}

// PersonalChanges is one atomic edit of a person's tracker. A put creates the record with that ID
// or replaces it. Deleting a list moves its tasks to the inbox, and deleting a missing record does
// nothing, so a client can safely send the same changes again.
type PersonalChanges struct {
	PutLists    []PersonalList `json:"put_lists"`
	PutTasks    []PersonalTask `json:"put_tasks"`
	DeleteTasks []string       `json:"delete_tasks"`
	DeleteLists []string       `json:"delete_lists"`
}

// requirePersonOwner allows only an active person, never an agent, to reach personal data.
func requirePersonOwner(actor Actor) error {
	if actor.Kind != ActorHuman || !actor.Active() {
		return forbidden("only the person who owns them can use personal tasks")
	}
	return nil
}

// GetPersonalWorkspace returns the caller's own lists and tasks, oldest list and newest task first.
func (s *Store) GetPersonalWorkspace(ctx context.Context, by Caller) (PersonalWorkspace, error) {
	actor, err := getActor(ctx, s.db, by.ActorID)
	if err != nil {
		return PersonalWorkspace{}, err
	}
	if err := requirePersonOwner(actor); err != nil {
		return PersonalWorkspace{}, err
	}

	workspace := PersonalWorkspace{Lists: []PersonalList{}, Tasks: []PersonalTask{}}

	lists, err := s.db.QueryContext(ctx, `SELECT id, name, color FROM personal_lists WHERE owner_id = ? ORDER BY created_at, id`, actor.ID)
	if err != nil {
		return PersonalWorkspace{}, fmt.Errorf("list personal lists: %w", err)
	}
	defer lists.Close()
	for lists.Next() {
		var list PersonalList
		if err := lists.Scan(&list.ID, &list.Name, &list.Color); err != nil {
			return PersonalWorkspace{}, fmt.Errorf("read personal list: %w", err)
		}
		workspace.Lists = append(workspace.Lists, list)
	}
	if err := lists.Err(); err != nil {
		return PersonalWorkspace{}, fmt.Errorf("list personal lists: %w", err)
	}

	rows, err := s.db.QueryContext(ctx, personalTaskSelect+` WHERE owner_id = ? ORDER BY created_at DESC, id`, actor.ID)
	if err != nil {
		return PersonalWorkspace{}, fmt.Errorf("list personal tasks: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		task, err := scanPersonalTask(rows)
		if err != nil {
			return PersonalWorkspace{}, err
		}
		workspace.Tasks = append(workspace.Tasks, task)
	}
	if err := rows.Err(); err != nil {
		return PersonalWorkspace{}, fmt.Errorf("list personal tasks: %w", err)
	}

	return workspace, nil
}

const personalTaskSelect = `SELECT id, title, notes, completed_at, important, priority, list_id,
	due_date, scheduled_date, scheduled_start_minutes, estimated_minutes, subtasks, created_at, updated_at
	FROM personal_tasks`

func scanPersonalTask(row interface{ Scan(...any) error }) (PersonalTask, error) {
	var task PersonalTask
	var completed, listID, due, scheduled sql.NullString
	var start sql.NullInt64
	var subtasks, created, updated string

	err := row.Scan(&task.ID, &task.Title, &task.Notes, &completed, &task.Important, &task.Priority, &listID,
		&due, &scheduled, &start, &task.EstimatedMinutes, &subtasks, &created, &updated)
	if err != nil {
		return PersonalTask{}, fmt.Errorf("read personal task: %w", err)
	}

	task.ListID, task.DueDate, task.ScheduledDate = personalInbox, due.String, scheduled.String
	if listID.Valid {
		task.ListID = listID.String
	}
	if start.Valid {
		minutes := int(start.Int64)
		task.ScheduledStartMinutes = &minutes
	}
	if err := json.Unmarshal([]byte(subtasks), &task.Subtasks); err != nil {
		return PersonalTask{}, fmt.Errorf("decode subtasks of personal task %s: %w", task.ID, err)
	}
	if task.CompletedAt, err = parseOptionalTime(completed); err != nil {
		return PersonalTask{}, err
	}
	task.CreatedAt, task.UpdatedAt, err = timestamps(created, updated)
	return task, err
}

// ApplyPersonalChanges saves an edit of the caller's own tracker in one transaction, with an event
// for each record that changed. Events carry only record IDs and are hidden from every event feed.
func (s *Store) ApplyPersonalChanges(ctx context.Context, by Caller, changes PersonalChanges) error {
	count := len(changes.PutLists) + len(changes.PutTasks) + len(changes.DeleteTasks) + len(changes.DeleteLists)
	if count == 0 {
		return invalid("changes", "must include at least one change")
	}
	if count > maxPersonalChanges {
		return invalid("changes", "must include at most %d changes", maxPersonalChanges)
	}

	return s.write(ctx, by, func(w *writeTx) error {
		if err := requirePersonOwner(w.caller); err != nil {
			return err
		}
		for _, list := range changes.PutLists {
			if err := w.putPersonalList(list); err != nil {
				return err
			}
		}
		for _, task := range changes.PutTasks {
			if err := w.putPersonalTask(task); err != nil {
				return err
			}
		}
		for _, id := range changes.DeleteTasks {
			if err := w.deletePersonalRecord(`DELETE FROM personal_tasks WHERE owner_id = ? AND id = ?`, "task_id", id, eventPersonalTaskDeleted); err != nil {
				return err
			}
		}
		for _, id := range changes.DeleteLists {
			if _, err := w.exec(`UPDATE personal_tasks SET list_id = NULL, updated_at = ? WHERE owner_id = ? AND list_id = ?`, w.timestamp(), w.caller.ID, id); err != nil {
				return fmt.Errorf("move tasks out of personal list %s: %w", id, err)
			}
			if err := w.deletePersonalRecord(`DELETE FROM personal_lists WHERE owner_id = ? AND id = ?`, "list_id", id, eventPersonalListDeleted); err != nil {
				return err
			}
		}
		return nil
	})
}

func (w *writeTx) deletePersonalRecord(query, key, id, kind string) error {
	result, err := w.exec(query, w.caller.ID, id)
	if err != nil {
		return fmt.Errorf("delete %s %s: %w", key, id, err)
	}
	deleted, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("delete %s %s: %w", key, id, err)
	}
	if deleted == 0 {
		return nil
	}
	return w.event("", TargetActor, w.caller.ID, kind, map[string]any{key: id})
}

func (w *writeTx) putPersonalList(list PersonalList) error {
	if !personalIDPattern.MatchString(list.ID) || list.ID == personalInbox {
		return invalid("put_lists.id", "must be 1 to 64 letters, digits, hyphens, or underscores, and not inbox")
	}
	name, err := singleLineText("put_lists.name", list.Name, maxPersonalListName)
	if err != nil {
		return err
	}
	if !labelColorPattern.MatchString(list.Color) {
		return invalid("put_lists.color", "must be a color such as #5379ff")
	}

	_, err = w.exec(`INSERT INTO personal_lists (owner_id, id, name, color, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (owner_id, id) DO UPDATE SET name = excluded.name,
		color = excluded.color, updated_at = excluded.updated_at`,
		w.caller.ID, list.ID, name, list.Color, w.timestamp(), w.timestamp())
	if err != nil {
		return fmt.Errorf("save personal list %s: %w", list.ID, err)
	}
	return w.event("", TargetActor, w.caller.ID, eventPersonalListSaved, map[string]any{"list_id": list.ID})
}

func (w *writeTx) putPersonalTask(task PersonalTask) error {
	task, err := validPersonalTask(task)
	if err != nil {
		return err
	}

	var listID sql.NullString
	if task.ListID != personalInbox {
		var found int
		err := w.tx.QueryRowContext(w.ctx, `SELECT 1 FROM personal_lists WHERE owner_id = ? AND id = ?`, w.caller.ID, task.ListID).Scan(&found)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid("put_tasks.list_id", "is not one of your lists")
		}
		if err != nil {
			return fmt.Errorf("find personal list %s: %w", task.ListID, err)
		}
		listID = nullString(task.ListID)
	}

	subtasks, err := json.Marshal(task.Subtasks)
	if err != nil {
		return fmt.Errorf("encode subtasks of personal task %s: %w", task.ID, err)
	}
	var completed sql.NullString
	if task.CompletedAt != nil {
		completed = nullString(task.CompletedAt.UTC().Format(timeLayout))
	}
	var start sql.NullInt64
	if task.ScheduledStartMinutes != nil {
		start = sql.NullInt64{Int64: int64(*task.ScheduledStartMinutes), Valid: true}
	}
	// A new task keeps the creation time it is sent with, so undoing a delete puts it back in place.
	created := w.timestamp()
	if !task.CreatedAt.IsZero() {
		created = task.CreatedAt.UTC().Format(timeLayout)
	}

	_, err = w.exec(`INSERT INTO personal_tasks (owner_id, id, title, notes, completed_at, important, priority,
		list_id, due_date, scheduled_date, scheduled_start_minutes, estimated_minutes, subtasks, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (owner_id, id) DO UPDATE SET
		title = excluded.title, notes = excluded.notes, completed_at = excluded.completed_at,
		important = excluded.important, priority = excluded.priority, list_id = excluded.list_id,
		due_date = excluded.due_date, scheduled_date = excluded.scheduled_date,
		scheduled_start_minutes = excluded.scheduled_start_minutes,
		estimated_minutes = excluded.estimated_minutes, subtasks = excluded.subtasks, updated_at = excluded.updated_at`,
		w.caller.ID, task.ID, task.Title, task.Notes, completed, task.Important, task.Priority, listID,
		nullString(task.DueDate), nullString(task.ScheduledDate), start, task.EstimatedMinutes, string(subtasks), created, w.timestamp())
	if err != nil {
		return fmt.Errorf("save personal task %s: %w", task.ID, err)
	}
	return w.event("", TargetActor, w.caller.ID, eventPersonalTaskSaved, map[string]any{"task_id": task.ID})
}

// validPersonalTask checks a task a client sent and returns it with its titles trimmed.
func validPersonalTask(task PersonalTask) (PersonalTask, error) {
	if !personalIDPattern.MatchString(task.ID) {
		return task, invalid("put_tasks.id", "must be 1 to 64 letters, digits, hyphens, or underscores")
	}

	var err error
	if task.Title, err = singleLineText("put_tasks.title", task.Title, maxPersonalTitle); err != nil {
		return task, err
	}
	if err := checkLength("put_tasks.notes", task.Notes, maxCommentLength); err != nil {
		return task, err
	}
	if !slices.Contains([]string{"", "urgent", "high", "medium", "low"}, task.Priority) {
		return task, invalid("put_tasks.priority", "must be urgent, high, medium, low, or empty")
	}
	for field, date := range map[string]string{"put_tasks.due_date": task.DueDate, "put_tasks.scheduled_date": task.ScheduledDate} {
		if date == "" {
			continue
		}
		if _, err := time.Parse(time.DateOnly, date); err != nil {
			return task, invalid(field, "must be a date such as 2026-12-31, or empty")
		}
	}
	if minutes := task.ScheduledStartMinutes; minutes != nil && (*minutes < 0 || *minutes > 1439) {
		return task, invalid("put_tasks.scheduled_start_minutes", "must be from 0 to 1439, or null")
	}
	if task.EstimatedMinutes < 1 || task.EstimatedMinutes > 1440 {
		return task, invalid("put_tasks.estimated_minutes", "must be from 1 to 1440")
	}
	if len(task.Subtasks) > maxPersonalSubtasks {
		return task, invalid("put_tasks.subtasks", "must hold at most %d subtasks", maxPersonalSubtasks)
	}

	subtasks := make([]PersonalSubtask, 0, len(task.Subtasks))
	seen := map[string]bool{}
	for _, subtask := range task.Subtasks {
		if !personalIDPattern.MatchString(subtask.ID) || seen[subtask.ID] {
			return task, invalid("put_tasks.subtasks.id", "must be unique within the task")
		}
		seen[subtask.ID] = true
		subtask.Title = strings.TrimSpace(subtask.Title)
		if subtask.Title, err = singleLineText("put_tasks.subtasks.title", subtask.Title, maxPersonalTitle); err != nil {
			return task, err
		}
		subtasks = append(subtasks, subtask)
	}
	task.Subtasks = subtasks

	return task, nil
}
