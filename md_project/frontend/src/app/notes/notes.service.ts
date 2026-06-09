import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

/** Lightweight shape returned by the list endpoint (no body). */
export interface NoteSummary {
  id: number;
  title: string;
  updated_at: string;
}

/** Full note returned by get/create/update. */
export interface Note {
  id: number;
  title: string;
  body_md: string;
  created_at: string;
  updated_at: string;
  tags: string[];
}

export interface NoteInput {
  title: string;
  body_md: string;
  tags: string[];
}

@Injectable({ providedIn: 'root' })
export class NotesService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBase}/api/notes`;

  list(tag?: string | null): Observable<NoteSummary[]> {
    const params = tag ? { params: { tag } } : undefined;
    return this.http.get<NoteSummary[]>(this.baseUrl, params);
  }

  get(id: number): Observable<Note> {
    return this.http.get<Note>(`${this.baseUrl}/${id}`);
  }

  create(input: NoteInput): Observable<Note> {
    return this.http.post<Note>(this.baseUrl, input);
  }

  update(id: number, input: NoteInput): Observable<Note> {
    return this.http.put<Note>(`${this.baseUrl}/${id}`, input);
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }

  /**
   * Download a note as a zip (note.md + images/). Header-authenticated, so it's
   * pulled through HttpClient as a Blob rather than a plain <a href>.
   */
  export(id: number): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/${id}/export`, { responseType: 'blob' });
  }
}
