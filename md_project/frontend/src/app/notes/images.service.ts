import { HttpClient, HttpEvent } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';

export interface UploadResult {
  id: number;
  url: string;
}

const API_IMAGE_PATH = '/api/images/';

/** True if a URL points at this API's image endpoint (relative or absolute). */
export function isApiImageUrl(url: string): boolean {
  return url.includes(API_IMAGE_PATH);
}

@Injectable({ providedIn: 'root' })
export class ImagesService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBase}/api`;

  /** Upload with progress events (the auth interceptor attaches the Bearer token). */
  upload(noteId: number, file: File): Observable<HttpEvent<UploadResult>> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<UploadResult>(`${this.baseUrl}/notes/${noteId}/images`, form, {
      reportProgress: true,
      observe: 'events',
    });
  }

  /**
   * Fetch image bytes as a Blob. The serving endpoint is header-authenticated,
   * so we pull it through HttpClient (interceptor adds the token) rather than
   * letting a plain <img> request go out unauthenticated. Accepts both relative
   * ("/api/images/5") and absolute URLs.
   */
  fetchBlob(url: string): Observable<Blob> {
    const fullUrl = /^https?:\/\//.test(url) ? url : `${environment.apiBase}${url}`;
    return this.http.get(fullUrl, { responseType: 'blob' });
  }
}
