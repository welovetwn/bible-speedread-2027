// 建置期工具：預解析遠東福音會各章節頁的 MP3 URL → data/audio_mp3_map.json
// 只儲存 URL 指標，不下載音訊；播放仍由使用者瀏覽器即時串流官方檔案。
// 用法：node tools/resolve-audio.mjs
import { readFileSync, writeFileSync } from 'fs';

const map = JSON.parse(readFileSync(new URL('../data/audio_fbc_map.json', import.meta.url)));
const OUT = new URL('../data/audio_mp3_map.json', import.meta.url);
const CONCURRENCY = 4;
const MP3_HREF = /href=["']([^"']+\.mp3)["']/i;

function chapterPageUrl(fid) {
  return map.chapterPageTemplate.replace('{fid}', String(fid));
}

async function resolveOne(fid) {
  const pageUrl = chapterPageUrl(fid);
  const res = await fetch(pageUrl, {
    headers: { 'User-Agent': 'BibleReading2027-web/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const html = await res.text();
  const m = MP3_HREF.exec(html);
  if (!m) throw new Error('no mp3 href');
  const encoded = encodeURI(m[1]).replace(/%5C/g, '/');
  return { mp3: new URL(encoded, pageUrl).toString(), page: pageUrl };
}

// 簡易 concurrency pool
async function pool(items, worker, concurrency) {
  const results = new Array(items.length);
  let idx = 0;
  async function run() {
    while (idx < items.length) {
      const i = idx++;
      try {
        results[i] = { ok: true, value: await worker(items[i]) };
      } catch (e) {
        results[i] = { ok: false, error: e.message };
      }
      if ((i + 1) % 50 === 0) console.log(`progress: ${i + 1}/${items.length}`);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, run));
  return results;
}

const tasks = [];
for (const book of map.books) {
  book.chapterFids.forEach((fid, ch) => {
    tasks.push({ code: book.code, chapter: ch + 1, fid });
  });
}
console.log(`total chapters: ${tasks.length}`);

const results = await pool(tasks, t => resolveOne(t.fid), CONCURRENCY);

const out = { source: map.source, generatedAt: new Date().toISOString(), books: {} };
let ok = 0, fail = 0;
const failures = [];
results.forEach((r, i) => {
  const t = tasks[i];
  if (!out.books[t.code]) out.books[t.code] = [];
  if (r.ok) {
    out.books[t.code][t.chapter - 1] = r.value;
    ok++;
  } else {
    out.books[t.code][t.chapter - 1] = null;
    fail++;
    failures.push(`${t.code}${t.chapter}: ${r.error}`);
  }
});
writeFileSync(OUT, JSON.stringify(out));
console.log(`done: ${ok} ok, ${fail} fail`);
if (failures.length) console.log('failures:\n' + failures.slice(0, 20).join('\n'));
