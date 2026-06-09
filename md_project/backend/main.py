import io
import os
import re
import zipfile
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, File, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import create_access_token, get_current_user, hash_password, verify_password
from database import Base, engine, get_db
from images import MAX_BYTES, ImageValidationError, image_path, validate_and_store
from models import Image, Note, Tag, User, note_tags
from schemas import (
    ImageOut,
    NoteCreate,
    NoteOut,
    NoteSummary,
    NoteUpdate,
    TagCreate,
    TagOut,
    Token,
    UserCreate,
    UserLogin,
    UserOut,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield


app = FastAPI(title="Markdown notes", lifespan=lifespan)

# Comma-separated list of allowed origins, e.g. "https://notes.example.com".
# Defaults to the local dev frontend.
CORS_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", "http://localhost:4200").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/auth/register", response_model=UserOut, status_code=201)
async def register(
    body: UserCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    existing = await db.execute(select(User).where(User.email == body.email))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(email=body.email, password_hash=hash_password(body.password))
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@app.post("/api/auth/login", response_model=Token)
async def login(
    body: UserLogin,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Token:
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalar_one_or_none()
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return Token(access_token=create_access_token(subject=str(user.id)))


@app.get("/api/auth/me", response_model=UserOut)
async def me(user: Annotated[User, Depends(get_current_user)]) -> User:
    return user


async def _get_owned_note(note_id: int, user: User, db: AsyncSession) -> Note:
    """Fetch a note by id, scoped to the owner. 404 if missing or not theirs.

    Tags eager-load via the relationship's selectin strategy.
    """
    result = await db.execute(
        select(Note).where(Note.id == note_id, Note.user_id == user.id)
    )
    note = result.scalar_one_or_none()
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


def _note_out(note: Note) -> NoteOut:
    return NoteOut(
        id=note.id,
        title=note.title,
        body_md=note.body_md,
        created_at=note.created_at,
        updated_at=note.updated_at,
        tags=[tag.name for tag in note.tags],
    )


async def _resolve_tags(names: list[str], user: User, db: AsyncSession) -> list[Tag]:
    """Map tag names to Tag rows for this user, creating any that don't exist.

    Names are normalized (trimmed, lowercased) and de-duplicated.
    """
    normalized: list[str] = []
    seen: set[str] = set()
    for raw in names:
        name = raw.strip().lower()[:50]
        if name and name not in seen:
            seen.add(name)
            normalized.append(name)
    if not normalized:
        return []

    existing = await db.execute(
        select(Tag).where(Tag.user_id == user.id, Tag.name.in_(normalized))
    )
    by_name = {tag.name: tag for tag in existing.scalars().all()}
    resolved: list[Tag] = []
    for name in normalized:
        tag = by_name.get(name)
        if tag is None:
            tag = Tag(user_id=user.id, name=name)
            db.add(tag)
            by_name[name] = tag
        resolved.append(tag)
    return resolved


@app.get("/api/notes", response_model=list[NoteSummary])
async def list_notes(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    tag: str | None = None,
) -> list[Note]:
    stmt = select(Note).where(Note.user_id == user.id)
    if tag:
        stmt = stmt.join(Note.tags).where(Tag.name == tag.strip().lower())
    stmt = stmt.order_by(Note.updated_at.desc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


@app.post("/api/notes", response_model=NoteOut, status_code=201)
async def create_note(
    body: NoteCreate,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> NoteOut:
    note = Note(user_id=user.id, title=body.title, body_md=body.body_md)
    note.tags = await _resolve_tags(body.tags, user, db)
    db.add(note)
    await db.commit()
    return _note_out(await _get_owned_note(note.id, user, db))


@app.get("/api/notes/{note_id}", response_model=NoteOut)
async def get_note(
    note_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> NoteOut:
    return _note_out(await _get_owned_note(note_id, user, db))


@app.put("/api/notes/{note_id}", response_model=NoteOut)
async def update_note(
    note_id: int,
    body: NoteUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> NoteOut:
    note = await _get_owned_note(note_id, user, db)
    note.title = body.title
    note.body_md = body.body_md
    note.tags = await _resolve_tags(body.tags, user, db)
    await db.commit()
    return _note_out(await _get_owned_note(note.id, user, db))


@app.delete("/api/notes/{note_id}", status_code=204)
async def delete_note(
    note_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    note = await _get_owned_note(note_id, user, db)
    await db.delete(note)
    await db.commit()


# Matches an image reference pointing at this API, with or without a host prefix:
#   http://localhost:8000/api/images/12   or   /api/images/12
_IMAGE_REF_RE = re.compile(r"(?:https?://[^\s)]+)?/api/images/(\d+)")


def _safe_filename(name: str) -> str:
    """Strip a note title down to a safe zip/Content-Disposition filename."""
    cleaned = re.sub(r"[^A-Za-z0-9 _-]", "", name).strip()
    return cleaned[:80] or "note"


@app.get("/api/notes/{note_id}/export")
async def export_note(
    note_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    note = await _get_owned_note(note_id, user, db)

    # Look up every image the body references, scoped to this user.
    ids = {int(m) for m in _IMAGE_REF_RE.findall(note.body_md)}
    images_by_id: dict[int, Image] = {}
    if ids:
        result = await db.execute(
            select(Image).where(Image.id.in_(ids), Image.user_id == user.id)
        )
        images_by_id = {img.id: img for img in result.scalars().all()}

    # Rewrite each resolvable reference to a relative path and collect its file.
    included: dict[str, "object"] = {}  # filename -> on-disk path

    def rewrite(match: re.Match[str]) -> str:
        img = images_by_id.get(int(match.group(1)))
        if img is None:
            return match.group(0)
        path = image_path(user.id, img.filename)
        if not path.exists():
            return match.group(0)
        included[img.filename] = path
        return f"images/{img.filename}"

    body = _IMAGE_REF_RE.sub(rewrite, note.body_md)
    markdown = f"# {note.title}\n\n{body}"

    def build_zip() -> bytes:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("note.md", markdown)
            for filename, path in included.items():
                zf.write(path, f"images/{filename}")
        return buffer.getvalue()

    data = await run_in_threadpool(build_zip)
    headers = {
        "Content-Disposition": f'attachment; filename="{_safe_filename(note.title)}.zip"'
    }
    return Response(content=data, media_type="application/zip", headers=headers)


@app.post("/api/notes/{note_id}/images", response_model=ImageOut, status_code=201)
async def upload_image(
    note_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    file: Annotated[UploadFile, File()],
) -> ImageOut:
    note = await _get_owned_note(note_id, user, db)

    # Read one byte past the cap so an oversized upload trips the limit without
    # pulling an unbounded amount into memory.
    data = await file.read(MAX_BYTES + 1)
    try:
        filename, mime, size = await run_in_threadpool(
            validate_and_store, user.id, data
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail)

    image = Image(
        user_id=user.id, note_id=note.id, filename=filename, mime=mime, size=size
    )
    db.add(image)
    await db.commit()
    await db.refresh(image)

    # Relative URL — host-agnostic so stored markdown survives a domain change;
    # the frontend prepends its configured API base when fetching.
    return ImageOut(id=image.id, url=f"/api/images/{image.id}")


@app.get("/api/images/{image_id}")
async def serve_image(
    image_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> FileResponse:
    result = await db.execute(
        select(Image).where(Image.id == image_id, Image.user_id == user.id)
    )
    image = result.scalar_one_or_none()
    if image is None:
        raise HTTPException(status_code=404, detail="Image not found")

    path = image_path(user.id, image.filename)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Image file missing")
    return FileResponse(path, media_type=image.mime)


@app.get("/api/tags", response_model=list[TagOut])
async def list_tags(
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[Tag]:
    result = await db.execute(
        select(Tag).where(Tag.user_id == user.id).order_by(Tag.name)
    )
    return list(result.scalars().all())


@app.post("/api/tags", response_model=TagOut, status_code=201)
async def create_tag(
    body: TagCreate,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Tag:
    name = body.name.strip().lower()
    if not name:
        raise HTTPException(status_code=422, detail="Tag name cannot be empty")
    existing = await db.execute(
        select(Tag).where(Tag.user_id == user.id, Tag.name == name)
    )
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=400, detail="Tag already exists")
    tag = Tag(user_id=user.id, name=name)
    db.add(tag)
    await db.commit()
    await db.refresh(tag)
    return tag


@app.delete("/api/tags/{tag_id}", status_code=204)
async def delete_tag(
    tag_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    result = await db.execute(
        select(Tag).where(Tag.id == tag_id, Tag.user_id == user.id)
    )
    tag = result.scalar_one_or_none()
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag not found")
    # Remove association rows explicitly — SQLite doesn't enforce the FK cascade.
    await db.execute(delete(note_tags).where(note_tags.c.tag_id == tag_id))
    await db.delete(tag)
    await db.commit()
