import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface Message {
  text: string;
}

@Injectable({ providedIn: 'root' })
export class MessageService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = 'http://localhost:8000/api/messages';

  list(): Observable<Message[]> {
    return this.http.get<Message[]>(this.baseUrl);
  }

  add(message: Message): Observable<Message> {
    return this.http.post<Message>(this.baseUrl, message);
  }
}
