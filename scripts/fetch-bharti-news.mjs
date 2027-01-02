import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const OUT_FILE = path.join(process.cwd(), 'data', 'news.json');
const SOURCES = [
  { board: 'OJAS', url: 'https://ojas.gujarat.gov.in/' },
  { board: 'GPSC', url: 'https://gpsc.gujarat.gov.in/' },
  { board: 'GSSSB', url: 'https://gsssb.gujarat.gov.in/' }
];
function classify(title) {
  const t = title.toLowerCase();
  if (/call[\s-]?letter|hall ticket|admit card|કોલ લેટર/.test(t)) return 'call-letter';
  if (/answer[\s-]?key|provisional key|final key|જવાબ કુંડળી/.test(t)) return 'answer-key';
  if (/result|merit list|selection list|પરિણામ/.test(t)) return 'result';
  if (/last date|closing date|અંતિમ તારીખ/.test(t)) return 'last-date';
  return 'new-bharti';
}
function parseDate(text) {
  const m = text.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}
function stripTags(s) { return s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
async function main() {
  let previous = { updatedAt: null, items: [] };
  try { previous = JSON.parse(await fs.readFile(OUT_FILE, 'utf8')); } catch {}
  const found = [];
  let successCount = 0;
  for (const src of SOURCES) {
    try {
      const res = await fetch(src.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GujaratBhartiPaperBot/1.0; +https://gujaratbhartipaper.in)' }, signal: AbortSignal.timeout(25000) });
      if (!res.ok) { console.error(`[${src.board}] HTTP ${res.status} - skipped, previous items preserved.`); continue; }
      const html = await res.text();
      const linkRe = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let match, count = 0;
      while ((match = linkRe.exec(html)) !== null && count < 40) {
        const title = stripTags(match[2]);
        if (title.length < 18 || title.length > 220) continue;
        if (!/(bharti|recruitment|advertisement|jaherat|result|call|answer|merit|exam|ભરતી|જાહેરાત|પરિણામ|પરીક્ષા)/i.test(title)) continue;
        let officialUrl;
        try { officialUrl = new URL(match[1], src.url).href; } catch { continue; }
        if (!/^https:\/\/([a-z0-9-]+\.)*gujarat\.gov\.in\//i.test(officialUrl)) continue;
        const category = classify(title);
        const id = crypto.createHash('sha1').update(officialUrl + '|' + title).digest('hex').slice(0, 12);
        found.push({ id, title, category, exam: null, board: src.board, postedDate: parseDate(title), lastDate: category === 'last-date' ? parseDate(title) : null, description: '', officialUrl });
        count++;
      }
      successCount++;
      console.log(`[${src.board}] OK - ${count} candidate announcements extracted.`);
    } catch (e) { console.error(`[${src.board}] Fetch failed: ${e.message} - skipped, previous items preserved.`); }
  }
  const byId = new Map();
  for (const it of [...(previous.items || []), ...found]) if (it && it.id && it.title && it.officialUrl) byId.set(it.id, it);
  const items = [...byId.values()].sort((a, b) => String(b.postedDate || '').localeCompare(String(a.postedDate || ''))).slice(0, 100);
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), items }, null, 2) + '\n', 'utf8');
  console.log(`data/news.json updated: ${items.length} total items (${found.length} newly found, ${successCount}/${SOURCES.length} sources OK).`);
  if (!successCount) { console.error('All official sources failed; previous news preserved.'); process.exitCode = 1; }
}
main().catch(e => { console.error('Unexpected error:', e); process.exit(1); });
