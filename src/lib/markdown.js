// A tiny, safe text formatter for blog posts.
// Everything is HTML-escaped first; only these patterns become markup:
//   ## heading / ### sub-heading      - bullet lines      1. numbered lines
//   **bold**      [link text](https://example.com)      blank line = new paragraph
import { url as validUrl } from './validate.js';

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function inline(escaped) {
  let out = escaped.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g, (all, text, href) => {
    // href was escaped with the rest of the text: undo that before validating.
    const raw = href.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    const safe = validUrl(raw);
    if (!safe) return all;
    return `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`;
  });
  return out;
}

export function renderPost(text) {
  const blocks = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const html = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim());
    if (lines.length === 1 && /^###\s+/.test(lines[0])) {
      html.push(`<h3>${inline(esc(lines[0].replace(/^###\s+/, '')))}</h3>`);
    } else if (lines.length === 1 && /^##\s+/.test(lines[0])) {
      html.push(`<h2>${inline(esc(lines[0].replace(/^##\s+/, '')))}</h2>`);
    } else if (lines.every((l) => /^[-•]\s+/.test(l))) {
      html.push(`<ul>${lines.map((l) => `<li>${inline(esc(l.replace(/^[-•]\s+/, '')))}</li>`).join('')}</ul>`);
    } else if (lines.every((l) => /^\d+[.)]\s+/.test(l))) {
      html.push(`<ol>${lines.map((l) => `<li>${inline(esc(l.replace(/^\d+[.)]\s+/, '')))}</li>`).join('')}</ol>`);
    } else {
      html.push(`<p>${lines.map((l) => inline(esc(l))).join('<br>')}</p>`);
    }
  }
  return html.join('\n');
}

/** Plain text (for descriptions, RSS and reading time). */
export function plainText(text) {
  return String(text || '')
    .replace(/^#{2,3}\s+/gm, '')
    .replace(/^[-•]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function readingMinutes(text) {
  const words = plainText(text).split(' ').filter(Boolean).length;
  return Math.max(1, Math.round(words / 180));
}
