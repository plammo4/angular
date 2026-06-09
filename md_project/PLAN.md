# Plan: Markdown notes app with images

Angular frontend + FastAPI backend. Split-pane live preview editor, drag/drop + paste image uploads, multi-user with JWT auth, tags, export to `.md` + images zip.

## Stack additions

**Backend**
- `sqlalchemy` + `aiosqlite` — ORM + SQLite (one file, zero ops; swap for Postgres later if needed)
- `passlib[bcrypt]` + `python-jose[cryptography]` — password hashing + JWT
- `python-multipart` — required for file uploads
- `pillow` — validate/normalize uploaded images
- No Alembic yet — `Base.metadata.create_all()` on startup is fine for v1

**Frontend**
- `marked` + `dompurify` — render markdown safely (sanitize before injecting HTML)
- `@angular/router` — routes for `/login`, `/register`, `/notes`, `/notes/:id`
- HTTP interceptor + route guard for auth — no extra dep needed

## Data model

```
User       id, email, password_hash, created_at
Note       id, user_id, title, body_md, created_at, updated_at
Tag        id, user_id, name           (unique per user)
NoteTag    note_id, tag_id             (many-to-many)
Image      id, user_id, note_id, filename, mime, size, created_at
```

Images live on disk at `backend/uploads/<user_id>/<uuid>.<ext>`, served via an auth-checked endpoint (so one user can't read another's images by guessing URLs).

## API surface

```
POST   /api/auth/register
POST   /api/auth/login            -> { access_token }
GET    /api/auth/me

GET    /api/notes                 ?tag=<name>&q=<search>
POST   /api/notes
GET    /api/notes/{id}
PUT    /api/notes/{id}
DELETE /api/notes/{id}
GET    /api/notes/{id}/export     -> zip (note.md + images/)

POST   /api/notes/{id}/images     -> multipart upload, returns { url }
GET    /api/images/{id}           -> serves bytes (auth-checked)

GET    /api/tags
POST   /api/tags
DELETE /api/tags/{id}
```

## Build phases

Each phase ends in a usable, demoable state.

### Phase 1 — Auth + skeleton
- **Backend:** SQLAlchemy setup, `User` model, register/login/me endpoints, JWT helpers, `get_current_user` dependency.
- **Frontend:** routing, `AuthService`, login + register pages, HTTP interceptor that attaches `Bearer <token>`, `authGuard` protecting `/notes`.
- **Demo:** register, log in, see a placeholder notes page.

### Phase 2 — Notes CRUD + editor
- **Backend:** `Note` model, full CRUD scoped to `current_user`.
- **Frontend:** sidebar list of notes, split-pane editor (textarea + live-rendered preview using `marked` + `DOMPurify`), explicit Save button.
- **Demo:** create/edit/delete notes, see markdown render live.

### Phase 3 — Images
- **Backend:** upload endpoint (validate MIME with Pillow, cap file size ~5 MB, write to per-user folder); auth-checked image serving endpoint.
- **Frontend:** drop zone over the editor + `paste` event handler on the textarea; on upload, insert `![](url)` at the cursor. Show inline upload progress.
- **Demo:** drag a PNG onto the editor or paste a screenshot, it appears in the preview.

### Phase 4 — Tags
- **Backend:** `Tag` + `NoteTag` models, list/create/delete tags, filter `GET /api/notes?tag=`.
- **Frontend:** tag chips on the note editor (add/remove), tag list in sidebar that filters notes.
- **Demo:** tag notes, filter by tag.

### Phase 5 — Export
- **Backend:** build a zip in-memory containing `note.md` (with image links rewritten to relative `images/<file>` paths) + the referenced image bytes.
- **Frontend:** Export button -> triggers download.
- **Demo:** download a note as a self-contained zip.

## Key decisions

1. **JWT in localStorage** — simple but vulnerable to XSS. Mitigation: aggressive `DOMPurify` config on rendered markdown (the only place we inject user-controlled HTML). Alternative is httpOnly cookies + CSRF tokens — more secure, more code. Going with localStorage + DOMPurify for v1.
2. **SQLite, single file** — fine up to ~tens of GB and modest concurrency. Easy to swap for Postgres later by changing one connection string.
3. **No auto-save** — explicit Save with a dirty indicator. Cheap to add later.
4. **Image deletion** — when an image is removed from markdown, the file is orphaned. Simplest: leave it (cheap storage). Defer cleanup; revisit if it becomes a problem.

## Suggested first build

Phase 1 (auth + skeleton). It's the riskiest part — once auth works end-to-end and the interceptor/guard are reliable, the rest is mostly CRUD plumbing.
