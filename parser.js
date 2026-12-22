/* BibleReadingParser 移植：解析讀經範圍字串為章節參照列表。
   兩種格式（與 Android 版相同）：
   - 一年計劃：「創世記1-4章」或「俄巴底亞書1章；約拿書1-4章」（全名＋章）
   - 八個月計劃：「創1-5」（簡稱壓縮式，可跨書卷如「創49-出2」） */
'use strict';

const ReadingParser = {
  ANNUAL_SEGMENT: /^(.+?)(\d+)(?:-(\d+))?章$/,
  COMPRESSED_RANGE: /^([^0-9]+)(\d+)-(?:([^0-9]+)(\d+)|(\d+))$/,

  // books: catalog.books（含 code/name/aliases/chapterCount/startChapterIndex）
  parse(readingText, books) {
    const normalized = readingText.trim().replace(/ /g, '');
    return normalized.includes('章')
      ? ReadingParser.parseAnnual(normalized, books)
      : ReadingParser.parseCompressed(normalized, books);
  },

  bookByName(books, name) {
    return books.find(b => b.name === name) || null;
  },
  bookByAlias(books, alias) {
    return books.find(b => b.name === alias || (b.aliases || []).includes(alias)) || null;
  },

  parseAnnual(text, books) {
    const out = [];
    for (const segment of text.split('；')) {
      const m = ReadingParser.ANNUAL_SEGMENT.exec(segment);
      if (!m) throw new Error('無法解析讀經範圍：' + segment);
      const book = ReadingParser.bookByName(books, m[1]);
      if (!book) throw new Error('未知書卷：' + m[1]);
      const start = parseInt(m[2], 10);
      const end = m[3] ? parseInt(m[3], 10) : start;
      out.push(...ReadingParser.expandSameBook(book, start, end));
    }
    return out;
  },

  parseCompressed(text, books) {
    const m = ReadingParser.COMPRESSED_RANGE.exec(text);
    if (!m) throw new Error('無法解析讀經範圍：' + text);
    const startBook = ReadingParser.bookByAlias(books, m[1]);
    if (!startBook) throw new Error('未知書卷簡稱：' + m[1]);
    const startChapter = parseInt(m[2], 10);
    const endBook = m[3]
      ? (ReadingParser.bookByAlias(books, m[3]) || (() => { throw new Error('未知書卷簡稱：' + m[3]); })())
      : startBook;
    const endChapter = parseInt(m[4] || m[5], 10);

    const startGlobal = ReadingParser.globalIndex(startBook, startChapter);
    const endGlobal = ReadingParser.globalIndex(endBook, endChapter);
    if (endGlobal < startGlobal) throw new Error('讀經範圍順序不正確：' + text);
    const out = [];
    for (let g = startGlobal; g <= endGlobal; g++) out.push(ReadingParser.refForGlobalIndex(g, books));
    return out;
  },

  expandSameBook(book, start, end) {
    if (start > end) throw new Error('章節範圍順序不正確：' + book.name + start + '-' + end);
    const out = [];
    for (let ch = start; ch <= end; ch++) {
      out.push({
        bookCode: book.code, bookName: book.name, chapter: ch,
        globalChapterIndex: ReadingParser.globalIndex(book, ch),
      });
    }
    return out;
  },

  globalIndex(book, chapter) {
    if (chapter < 1 || chapter > book.chapterCount) throw new Error(book.name + '沒有第 ' + chapter + ' 章');
    return book.startChapterIndex + chapter - 1;
  },

  refForGlobalIndex(globalIndex, books) {
    const ordered = books.slice().sort((a, b) => a.startChapterIndex - b.startChapterIndex);
    const book = ordered.filter(b => globalIndex >= b.startChapterIndex && globalIndex < b.startChapterIndex + b.chapterCount).pop();
    if (!book) throw new Error('章節索引超出範圍：' + globalIndex);
    return {
      bookCode: book.code, bookName: book.name,
      chapter: globalIndex - book.startChapterIndex + 1,
      globalChapterIndex: globalIndex,
    };
  },
};
