import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Message, MessageService } from './message.service';

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly messages = inject(MessageService);

  protected readonly items = signal<Message[]>([]);
  protected readonly draft = signal('');
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.refresh();
  }

  protected refresh(): void {
    this.messages.list().subscribe({
      next: (list) => this.items.set(list),
      error: (err) => this.error.set(`Failed to load: ${err.message}`),
    });
  }

  protected submit(): void {
    const text = this.draft().trim();
    if (!text) return;
    this.messages.add({ text }).subscribe({
      next: (created) => {
        this.items.update((list) => [...list, created]);
        this.draft.set('');
        this.error.set(null);
      },
      error: (err) => this.error.set(`Failed to send: ${err.message}`),
    });
  }
}
