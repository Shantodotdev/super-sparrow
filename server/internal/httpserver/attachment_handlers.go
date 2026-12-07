package httpserver

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/shantodotdev/super-sparrow/server/internal/store"
)

// contentUploadTimeout is how long a replacement file has to arrive.
const contentUploadTimeout = 5 * time.Minute

type attachmentView struct {
	ID               string    `json:"id"`
	ProjectKey       string    `json:"project_key"`
	IssueKey         string    `json:"issue_key"`
	SubissueID       string    `json:"subissue_id,omitempty"`
	FindingID        string    `json:"finding_id,omitempty"`
	Filename         string    `json:"filename"`
	ContentType      string    `json:"content_type"`
	ByteSize         int64     `json:"byte_size"`
	Revision         int       `json:"revision"`
	URL              string    `json:"url"`
	CreatedByActorID string    `json:"created_by_actor_id"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

func newAttachmentView(a store.Attachment) attachmentView {
	return attachmentView{ID: a.ID, ProjectKey: a.ProjectKey, IssueKey: a.IssueKey, SubissueID: a.SubissueID,
		FindingID: a.FindingID, Filename: a.Filename,
		ContentType: a.ContentType, ByteSize: a.ByteSize, Revision: a.Revision, URL: a.URLPath(),
		CreatedByActorID: a.CreatedByID, CreatedAt: a.CreatedAt, UpdatedAt: a.UpdatedAt}
}

// inlineTypes are the content types a browser may show in the page. Everything else, including
// HTML, SVG, and scripts, is sent as a download.
var inlineTypes = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true, "application/pdf": true,
}

func isInline(contentType string) bool {
	return inlineTypes[contentType] || strings.HasPrefix(contentType, "video/") || strings.HasPrefix(contentType, "audio/")
}

type beginAttachmentRequest struct {
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	ByteSize    int64  `json:"byte_size"`
}

// beginAttachment records a pending attachment and answers with the link the client sends the
// file to. The file goes straight to the bucket; completeAttachment confirms it.
func (s *server) beginAttachment(w http.ResponseWriter, r *http.Request) error {
	return s.beginTargetAttachment(w, r, func(*http.Request) (store.AttachmentTarget, error) {
		return store.AttachmentTarget{}, nil
	})
}

// beginSubissueAttachment starts an attachment on one of the issue's subissues.
func (s *server) beginSubissueAttachment(w http.ResponseWriter, r *http.Request) error {
	return s.beginTargetAttachment(w, r, subissueTarget)
}

// beginFindingAttachment starts an attachment on one of the issue's findings.
func (s *server) beginFindingAttachment(w http.ResponseWriter, r *http.Request) error {
	return s.beginTargetAttachment(w, r, s.findingTarget)
}

// subissueTarget names the subissue in the request path.
func subissueTarget(r *http.Request) (store.AttachmentTarget, error) {
	return store.AttachmentTarget{SubissueID: r.PathValue("subissue")}, nil
}

// findingTarget resolves the finding in the request path, which also checks it is on the issue.
func (s *server) findingTarget(r *http.Request) (store.AttachmentTarget, error) {
	_, finding, err := s.findingFromPath(r)
	if err != nil {
		return store.AttachmentTarget{}, err
	}
	return store.AttachmentTarget{FindingID: finding.ID}, nil
}

func (s *server) beginTargetAttachment(w http.ResponseWriter, r *http.Request, resolve func(*http.Request) (store.AttachmentTarget, error)) error {
	var req beginAttachmentRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	target, err := resolve(r)
	if err != nil {
		return err
	}

	attachment, upload, err := s.store.BeginTargetAttachment(r.Context(), identityFrom(r.Context()).caller(), r.PathValue("key"),
		target, req.Filename, req.ContentType, req.ByteSize)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"attachment": newAttachmentView(attachment),
		"upload":     map[string]any{"url": upload.URL, "method": http.MethodPut, "headers": upload.Headers},
	})
	return nil
}

func (s *server) completeAttachment(w http.ResponseWriter, r *http.Request) error {
	attachment, err := s.store.CompleteAttachment(r.Context(), identityFrom(r.Context()).caller(), r.PathValue("id"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachment": newAttachmentView(attachment)})
	return nil
}

func (s *server) listAttachments(w http.ResponseWriter, r *http.Request) error {
	attachments, err := s.store.ListIssueAttachments(r.Context(), r.PathValue("key"))
	return writeAttachments(w, attachments, err)
}

// listSubissueAttachments lists the files of one of the issue's subissues.
func (s *server) listSubissueAttachments(w http.ResponseWriter, r *http.Request) error {
	target, _ := subissueTarget(r)
	attachments, err := s.store.ListTargetAttachments(r.Context(), r.PathValue("key"), target)
	return writeAttachments(w, attachments, err)
}

// listFindingAttachments lists the files of one of the issue's findings.
func (s *server) listFindingAttachments(w http.ResponseWriter, r *http.Request) error {
	target, err := s.findingTarget(r)
	if err != nil {
		return err
	}
	attachments, err := s.store.ListTargetAttachments(r.Context(), r.PathValue("key"), target)
	return writeAttachments(w, attachments, err)
}

func writeAttachments(w http.ResponseWriter, attachments []store.Attachment, err error) error {
	if err != nil {
		return err
	}

	views := make([]attachmentView, 0, len(attachments))
	for _, attachment := range attachments {
		views = append(views, newAttachmentView(attachment))
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachments": views})
	return nil
}

// downloadAttachment sends the caller to a short-lived signed link to the file in the bucket,
// which answers Range requests for seeking in videos and resuming downloads. Only images, video,
// audio, and PDF are shown in the page; every other type is forced to download with a generic
// content type, so a browser never runs an uploaded page or script.
func (s *server) downloadAttachment(w http.ResponseWriter, r *http.Request) error {
	attachment, err := s.store.GetAttachment(r.Context(), r.PathValue("id"))
	if err != nil {
		return err
	}

	contentType, disposition := "application/octet-stream", "attachment; filename*=UTF-8''"+encodeFilename(attachment.Filename)
	if isInline(attachment.ContentType) {
		contentType, disposition = attachment.ContentType, "inline"
	}

	w.Header().Set("Cache-Control", "private, no-store")
	http.Redirect(w, r, s.store.DownloadURL(attachment, contentType, disposition), http.StatusFound)
	return nil
}

// attachmentContent streams the attachment's bytes through the server so the app can edit them,
// without a cross-origin read of the bucket. The bytes are sent as an opaque download that a
// browser never renders, whatever the file holds.
func (s *server) attachmentContent(w http.ResponseWriter, r *http.Request) error {
	attachment, err := s.store.GetAttachment(r.Context(), r.PathValue("id"))
	if err != nil {
		return err
	}

	content, err := s.store.ReadAttachmentContent(r.Context(), attachment)
	if err != nil {
		return err
	}
	defer content.Close()

	header := w.Header()
	header.Set("Content-Type", "application/octet-stream")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	header.Set("Content-Disposition", "attachment; filename*=UTF-8''"+encodeFilename(attachment.Filename))
	header.Set("Cache-Control", "private, no-store")
	header.Set("ETag", `"`+strconv.Itoa(attachment.Revision)+`"`)
	header.Set("Content-Length", strconv.FormatInt(attachment.ByteSize, 10))

	w.WriteHeader(http.StatusOK)
	// The headers are sent, so a failed copy can only cut the body short, which the client sees
	// as fewer bytes than Content-Length.
	_, _ = io.Copy(w, content)
	return nil
}

// replaceAttachmentContent replaces the attachment's file with the raw request body. The revision
// query parameter names the revision the edit started from; a newer one answers 409.
func (s *server) replaceAttachmentContent(w http.ResponseWriter, r *http.Request) error {
	revision, err := strconv.Atoi(r.URL.Query().Get("revision"))
	if err != nil || revision < 1 {
		return &store.ValidationError{Field: "revision", Message: "must be the attachment's current revision, a whole number of at least 1"}
	}

	// The server's read timeout is sized for small JSON bodies, so a file gets a longer one.
	if err := http.NewResponseController(w).SetReadDeadline(time.Now().Add(contentUploadTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return fmt.Errorf("extend read deadline: %w", err)
	}

	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, store.MaxEditableBytes))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return store.Refuse(store.ErrTooLarge, "file contents can be read and edited up to %d bytes", store.MaxEditableBytes)
	}
	if err != nil {
		return &store.ValidationError{Field: "body", Message: "could not be read"}
	}

	attachment, err := s.store.ReplaceAttachmentContent(r.Context(), identityFrom(r.Context()).caller(), r.PathValue("id"), revision, data)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"attachment": newAttachmentView(attachment)})
	return nil
}

func (s *server) deleteAttachment(w http.ResponseWriter, r *http.Request) error {
	if err := s.store.DeleteAttachment(r.Context(), identityFrom(r.Context()).caller(), r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// encodeFilename percent-encodes a name for the filename* parameter of Content-Disposition
// (RFC 5987): everything but unreserved characters.
func encodeFilename(name string) string {
	var out strings.Builder
	for _, b := range []byte(name) {
		switch {
		case b >= 'a' && b <= 'z', b >= 'A' && b <= 'Z', b >= '0' && b <= '9', strings.IndexByte("-._~", b) >= 0:
			out.WriteByte(b)
		default:
			out.WriteString("%" + strings.ToUpper(strconv.FormatInt(int64(b)+0x100, 16)[1:]))
		}
	}
	return out.String()
}
