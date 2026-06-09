import DOMPurify from 'dompurify';
import { marked } from 'marked';

// GitHub-ish defaults: line breaks honored, no deprecated mangling.
marked.setOptions({ gfm: true, breaks: true });

/**
 * Render markdown to sanitized HTML.
 *
 * Security: the JWT lives in localStorage, so a single XSS here would leak it.
 * This is the only place we inject user-controlled HTML, so DOMPurify runs in a
 * deliberately tight configuration — no scripts, no inline event handlers, no
 * `style`/`id` (avoids DOM-clobbering), and links/images restricted to safe
 * schemes. Never bypass this with bypassSecurityTrustHtml.
 */
export function renderMarkdown(md: string): string {
  const rawHtml = marked.parse(md ?? '', { async: false }) as string;
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'id', 'onerror', 'onload'],
    ALLOW_DATA_ATTR: false,
  });
}
