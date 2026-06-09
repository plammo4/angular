import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Observable, map, of, tap } from 'rxjs';

import { AuthService } from '../../auth/auth.service';
import { ImagesService, isApiImageUrl } from '../../notes/images.service';
import { renderMarkdown } from '../../notes/markdown';
import { Note, NoteSummary, NotesService } from '../../notes/notes.service';
import { Tag, TagsService } from '../../notes/tags.service';

@Component({
  selector: 'app-notes',
  imports: [FormsModule],
  templateUrl: './notes.component.html',
  styleUrl: './notes.component.css',
})
export class NotesComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly notes = inject(NotesService);
  private readonly images = inject(ImagesService);
  private readonly tagsService = inject(TagsService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly auth = inject(AuthService);

  private readonly bodyArea = viewChild<ElementRef<HTMLTextAreaElement>>('bodyArea');

  protected readonly list = signal<NoteSummary[]>([]);
  protected readonly selectedId = signal<number | null>(null);
  protected readonly title = signal('');
  protected readonly body = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly exporting = signal(false);
  protected readonly editing = signal(false);

  // Tags: chips on the open note + the sidebar vocabulary/filter.
  protected readonly tags = signal<string[]>([]);
  protected readonly newTag = signal('');
  protected readonly allTags = signal<Tag[]>([]);
  protected readonly activeTag = signal<string | null>(null);

  // Image upload UI state.
  protected readonly dragOver = signal(false);
  protected readonly uploading = signal(false);
  protected readonly uploadProgress = signal(0);

  // Baseline for the dirty check — what we last loaded/saved.
  private readonly savedTitle = signal('');
  private readonly savedBody = signal('');
  private readonly savedTags = signal<string[]>([]);

  // Auth'd images are fetched as blobs and shown via object URLs. The map is
  // keyed by the API url stored in the markdown; cacheVersion bumps to force the
  // preview to recompute once a blob arrives. inFlight de-dupes concurrent fetches.
  private readonly blobCache = new Map<string, string>();
  private readonly inFlight = new Set<string>();
  private readonly cacheVersion = signal(0);

  protected readonly preview = computed(() => {
    this.cacheVersion();
    let html = renderMarkdown(this.body());
    for (const [apiUrl, objectUrl] of this.blobCache) {
      if (html.includes(apiUrl)) html = html.split(apiUrl).join(objectUrl);
    }
    return html;
  });

  protected readonly dirty = computed(
    () =>
      this.title() !== this.savedTitle() ||
      this.body() !== this.savedBody() ||
      !sameTags(this.tags(), this.savedTags()),
  );
  protected readonly canSave = computed(
    () => this.editing() && this.title().trim().length > 0 && this.dirty() && !this.saving(),
  );
  // Export reflects the saved server state, so only a clean, persisted note.
  protected readonly canExport = computed(
    () => this.selectedId() !== null && !this.dirty() && !this.exporting(),
  );

  constructor() {
    // Side effect (kept out of the pure `preview` computed): whenever the body
    // changes, kick off blob fetches for any image URLs we haven't cached yet.
    effect(() => {
      const html = renderMarkdown(this.body());
      const re = /src="([^"]+)"/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(html)) !== null) {
        const url = match[1];
        if (isApiImageUrl(url) && !this.blobCache.has(url)) {
          this.loadBlob(url);
        }
      }
    });

    this.destroyRef.onDestroy(() => {
      for (const objectUrl of this.blobCache.values()) URL.revokeObjectURL(objectUrl);
    });
  }

  ngOnInit(): void {
    this.auth.fetchMe().subscribe({ error: (err) => this.handleError(err) });
    this.loadList();
    this.loadTags();
  }

  private loadList(): void {
    this.notes.list(this.activeTag()).subscribe({
      next: (notes) => this.list.set(notes),
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  private loadTags(): void {
    this.tagsService.list().subscribe({
      next: (tags) => this.allTags.set(tags),
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  protected select(id: number): void {
    if (id === this.selectedId()) return;
    if (!this.confirmDiscard()) return;
    this.error.set(null);
    this.notes.get(id).subscribe({
      next: (note) => this.openNote(note),
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  protected newNote(): void {
    if (!this.confirmDiscard()) return;
    this.error.set(null);
    this.selectedId.set(null);
    this.title.set('');
    this.body.set('');
    this.tags.set([]);
    this.newTag.set('');
    this.savedTitle.set('');
    this.savedBody.set('');
    this.savedTags.set([]);
    this.editing.set(true);
  }

  protected save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.error.set(null);
    const id = this.selectedId();
    const request$ = id === null ? this.notes.create(this.input()) : this.notes.update(id, this.input());
    request$.subscribe({
      next: (note) => {
        this.saving.set(false);
        this.openNote(note);
        this.loadList();
        this.loadTags(); // saving may have created new tags
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.handleError(err);
      },
    });
  }

  protected remove(id: number, event: MouseEvent): void {
    event.stopPropagation();
    if (!confirm('Delete this note? This cannot be undone.')) return;
    this.notes.delete(id).subscribe({
      next: () => {
        this.list.update((notes) => notes.filter((n) => n.id !== id));
        if (this.selectedId() === id) this.closeEditor();
      },
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  protected exportNote(): void {
    const id = this.selectedId();
    if (id === null || !this.canExport()) return;
    this.exporting.set(true);
    this.error.set(null);
    this.notes.export(id).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        this.downloadBlob(blob, `${safeFilename(this.title())}.zip`);
      },
      error: (err: HttpErrorResponse) => {
        this.exporting.set(false);
        this.handleError(err);
      },
    });
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  protected logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }

  // --- Tags ---

  /** Add the chip currently typed into the tag input (Enter or button). */
  protected addTag(): void {
    const name = this.newTag().trim().toLowerCase();
    this.newTag.set('');
    if (!name || this.tags().includes(name)) return;
    this.tags.update((t) => [...t, name]);
  }

  protected removeTag(name: string): void {
    this.tags.update((t) => t.filter((x) => x !== name));
  }

  /** Filter the sidebar note list by a tag (or clear with null). */
  protected filterByTag(name: string | null): void {
    this.activeTag.set(name);
    this.loadList();
  }

  protected deleteTag(tag: Tag, event: MouseEvent): void {
    event.stopPropagation();
    if (!confirm(`Delete the tag “${tag.name}” from all notes?`)) return;
    this.tagsService.delete(tag.id).subscribe({
      next: () => {
        this.allTags.update((tags) => tags.filter((t) => t.id !== tag.id));
        if (this.activeTag() === tag.name) this.filterByTag(null);
        // Drop it from the open note's chips too, if shown.
        this.tags.update((t) => t.filter((x) => x !== tag.name));
        this.savedTags.update((t) => t.filter((x) => x !== tag.name));
      },
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  // --- Image upload (drag/drop + paste) ---

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    if (event.dataTransfer?.files?.length) this.handleFiles(event.dataTransfer.files);
  }

  protected onPaste(event: ClipboardEvent): void {
    const files = event.clipboardData?.files;
    if (files?.length && Array.from(files).some((f) => f.type.startsWith('image/'))) {
      event.preventDefault();
      this.handleFiles(files);
    }
  }

  private handleFiles(files: FileList): void {
    const images = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (images.length === 0 || this.uploading()) return;
    this.error.set(null);
    // Need a saved note (and its id) to attach images to — create one if this is
    // a fresh draft. The user still explicitly Saves to persist the inserted links.
    this.ensureNoteId().subscribe({
      next: (noteId) => this.uploadNext(noteId, images, 0),
      error: (err: HttpErrorResponse) => this.handleError(err),
    });
  }

  private uploadNext(noteId: number, files: File[], index: number): void {
    if (index >= files.length) {
      this.uploading.set(false);
      this.uploadProgress.set(0);
      return;
    }
    this.uploading.set(true);
    this.uploadProgress.set(0);
    this.images.upload(noteId, files[index]).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          this.uploadProgress.set(Math.round((event.loaded / event.total) * 100));
        } else if (event.type === HttpEventType.Response && event.body) {
          const alt = files[index].name.replace(/\.[^.]+$/, '');
          this.insertAtCursor(`![${alt}](${event.body.url})\n`);
          this.uploadNext(noteId, files, index + 1);
        }
      },
      error: (err: HttpErrorResponse) => {
        this.uploading.set(false);
        this.uploadProgress.set(0);
        this.handleError(err);
      },
    });
  }

  private ensureNoteId(): Observable<number> {
    const id = this.selectedId();
    if (id !== null) return of(id);
    const draft = {
      title: this.title().trim() || 'Untitled',
      body_md: this.body(),
      tags: this.tags(),
    };
    return this.notes.create(draft).pipe(
      tap((note) => {
        this.openNote(note);
        this.loadList();
      }),
      map((note) => note.id),
    );
  }

  private insertAtCursor(text: string): void {
    const el = this.bodyArea()?.nativeElement;
    const current = this.body();
    if (!el) {
      this.body.set(current + text);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    this.body.set(current.slice(0, start) + text + current.slice(end));
    queueMicrotask(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  }

  private loadBlob(url: string): void {
    if (this.inFlight.has(url) || this.blobCache.has(url)) return;
    this.inFlight.add(url);
    this.images
      .fetchBlob(url)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          this.inFlight.delete(url);
          this.blobCache.set(url, URL.createObjectURL(blob));
          this.cacheVersion.update((v) => v + 1);
        },
        error: () => this.inFlight.delete(url),
      });
  }

  private input(): { title: string; body_md: string; tags: string[] } {
    return { title: this.title().trim(), body_md: this.body(), tags: this.tags() };
  }

  private openNote(note: Note): void {
    this.selectedId.set(note.id);
    this.title.set(note.title);
    this.body.set(note.body_md);
    this.tags.set(note.tags);
    this.newTag.set('');
    this.savedTitle.set(note.title);
    this.savedBody.set(note.body_md);
    this.savedTags.set(note.tags);
    this.editing.set(true);
  }

  private closeEditor(): void {
    this.selectedId.set(null);
    this.title.set('');
    this.body.set('');
    this.tags.set([]);
    this.newTag.set('');
    this.savedTitle.set('');
    this.savedBody.set('');
    this.savedTags.set([]);
    this.editing.set(false);
  }

  private confirmDiscard(): boolean {
    return !this.dirty() || confirm('Discard unsaved changes?');
  }

  private handleError(err: HttpErrorResponse): void {
    if (err.status === 401) {
      this.auth.logout();
      this.router.navigateByUrl('/login');
      return;
    }
    this.error.set(err.error?.detail ?? 'Something went wrong');
  }
}

/** Order-insensitive equality for tag name lists. */
function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t) => b.includes(t));
}

/** Strip a title down to a safe download filename (mirrors the backend). */
function safeFilename(title: string): string {
  const cleaned = title.replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 80);
  return cleaned || 'note';
}
