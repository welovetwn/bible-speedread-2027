'use strict';

(function (root) {
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function isEscaped(text, pos) {
    let slashes = 0;
    for (let i = pos - 1; i >= 0 && text[i] === '\\'; --i) slashes++;
    return slashes % 2 === 1;
  }

  function findClosing(text, marker, start) {
    let pos = start;
    while ((pos = text.indexOf(marker, pos)) !== -1) {
      if (!isEscaped(text, pos)) return pos;
      pos += marker.length;
    }
    return -1;
  }

  function safeUrl(url) {
    const value = String(url || '').trim();
    if (!value || /[\u0000-\u0020<>]/.test(value)) return null;
    if (/^https?:\/\/./i.test(value) || /^mailto:./i.test(value)) return value;
    return null;
  }

  function renderLink(label, url) {
    return '<a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">' + renderInline(label, false) + '</a>';
  }

  function renderInline(text, allowLinks) {
    if (allowLinks === undefined) allowLinks = true;
    let out = '';
    let i = 0;
    while (i < text.length) {
      const ch = text[i];

      if (ch === '\\' && i + 1 < text.length && /[\\`*_\[\]~]/.test(text[i + 1])) {
        out += escHtml(text[i + 1]);
        i += 2;
        continue;
      }

      if (ch === '`') {
        const close = findClosing(text, '`', i + 1);
        if (close > i + 1) {
          out += '<code>' + escHtml(text.slice(i + 1, close)) + '</code>';
          i = close + 1;
          continue;
        }
      }

      if (text.startsWith('**', i) || text.startsWith('__', i)) {
        const marker = text.slice(i, i + 2);
        const close = findClosing(text, marker, i + 2);
        if (close > i + 2) {
          out += '<strong>' + renderInline(text.slice(i + 2, close), allowLinks) + '</strong>';
          i = close + 2;
          continue;
        }
      }

      if (text.startsWith('~~', i)) {
        const close = findClosing(text, '~~', i + 2);
        if (close > i + 2) {
          out += '<del>' + renderInline(text.slice(i + 2, close), allowLinks) + '</del>';
          i = close + 2;
          continue;
        }
      }

      if (allowLinks && ch === '[') {
        const closeBracket = findClosing(text, ']', i + 1);
        if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
          const closeParen = findClosing(text, ')', closeBracket + 2);
          if (closeParen > closeBracket + 2) {
            const label = text.slice(i + 1, closeBracket);
            const url = safeUrl(text.slice(closeBracket + 2, closeParen));
            if (url) {
              out += renderLink(label, url);
              i = closeParen + 1;
              continue;
            }
          }
        }
      }

      if (allowLinks && (text.slice(i, i + 7).toLowerCase() === 'http://' || text.slice(i, i + 8).toLowerCase() === 'https://')) {
        let end = i;
        while (end < text.length && !/\s/.test(text[end]) && text[end] !== '<' && text[end] !== '>' && text[end] !== '"' && text[end] !== "'") end++;
        let raw = text.slice(i, end);
        let trailing = '';
        while (raw && /[.,;:!?)\]}，。；：！？）》」』、]/.test(raw.slice(-1))) {
          trailing = raw.slice(-1) + trailing;
          raw = raw.slice(0, -1);
        }
        const url = safeUrl(raw);
        if (url) {
          out += '<a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escHtml(raw) + '</a>' + escHtml(trailing);
          i = end;
          continue;
        }
      }

      if ((ch === '*' || ch === '_') && text[i + 1] !== ch) {
        if (!(ch === '_' && /\w/.test(text[i - 1] || '') && /\w/.test(text[i + 1] || ''))) {
          const close = findClosing(text, ch, i + 1);
          if (close > i + 1) {
            out += '<em>' + renderInline(text.slice(i + 1, close), allowLinks) + '</em>';
            i = close + 1;
            continue;
          }
        }
      }

      out += escHtml(ch);
      i++;
    }
    return out;
  }

  function isBlank(line) {
    return /^\s*$/.test(line);
  }

  function isHeading(line) {
    return /^(#{1,4})\s+(.+?)\s*#*\s*$/.test(line);
  }

  function isHr(line) {
    return /^\s*(?:[-*_]\s*){3,}$/.test(line);
  }

  function isQuote(line) {
    return /^\s*>\s?/.test(line);
  }

  function isUl(line) {
    return /^\s*[-*+]\s+\S/.test(line);
  }

  function isOl(line) {
    return /^\s*\d{1,9}[.)]\s+\S/.test(line);
  }

  function isFence(line) {
    return line.trim().startsWith('```');
  }

  function isBlockStart(line) {
    return isFence(line) || isHeading(line) || isHr(line) || isQuote(line) || isUl(line) || isOl(line);
  }

  function renderMarkdown(src) {
    const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      if (isBlank(lines[i])) {
        i++;
        continue;
      }

      if (isFence(lines[i])) {
        const code = [];
        i++;
        while (i < lines.length && lines[i].trim() !== '```') {
          code.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push('<pre><code>' + escHtml(code.join('\n')) + '</code></pre>');
        continue;
      }

      const heading = lines[i].match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const level = heading[1].length;
        out.push('<div class="md-heading md-h' + level + '">' + renderInline(heading[2]) + '</div>');
        i++;
        continue;
      }

      if (isHr(lines[i])) {
        out.push('<hr>');
        i++;
        continue;
      }

      if (isQuote(lines[i])) {
        const quoted = [];
        while (i < lines.length && isQuote(lines[i])) {
          quoted.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + renderMarkdown(quoted.join('\n')) + '</blockquote>');
        continue;
      }

      if (isUl(lines[i])) {
        const items = [];
        while (i < lines.length && isUl(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
          i++;
        }
        out.push('<ul>' + items.map(item => '<li>' + renderInline(item) + '</li>').join('') + '</ul>');
        continue;
      }

      if (isOl(lines[i])) {
        const items = [];
        while (i < lines.length && isOl(lines[i])) {
          items.push(lines[i].replace(/^\s*\d{1,9}[.)]\s+/, ''));
          i++;
        }
        out.push('<ol>' + items.map(item => '<li>' + renderInline(item) + '</li>').join('') + '</ol>');
        continue;
      }

      const paragraph = [];
      while (i < lines.length && !isBlank(lines[i]) && !isBlockStart(lines[i])) {
        paragraph.push(lines[i]);
        i++;
      }
      out.push('<p>' + paragraph.map(line => renderInline(line)).join('<br>') + '</p>');
    }

    return out.join('');
  }

  const api = { render: renderMarkdown, renderInline, escape: escHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MarkdownMini = api;
})(typeof window !== 'undefined' ? window : globalThis);
