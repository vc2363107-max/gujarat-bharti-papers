import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const OUT_FILE = path.join(process.cwd(), 'data', 'news.json');
const SOURCES = [
  { board: 'OJAS', url: 'https://ojas.gujarat.gov.in/' },
  { board: 'GPSC', url: 'https://gpsc.gujarat.gov.in/' },
  { board: 'GSSSB', url: 'https://gsssb.gujarat.gov.in/' },
  { board: 'GPSSB', url: 'https://gpssb.gujarat.gov.in/' },
  { board: 'GPRB', url: 'https://gprb.gujarat.gov.in/' }
];
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const MONTHS = { jan:0, january:0, feb:1, february:1, mar:2, march:2, apr:3, april:3, may:4, jun:5, june:5, jul:6, july:6, aug:7, august:7, sep:8, sept:8, september:8, oct:9, october:9, nov:10, november:10, dec:11, december:11 };
function iso(y, m, d) { const dt = new Date(Date.UTC(y, m, d)); return isNaN(dt) ? null : dt.toISOString().slice(0, 10); }
function gujDigits(s) { return String(s).replace(/[૦-૯]/g, c => '૦૧૨૩૪૫૬૭૮૯'.indexOf(c)); }
function parseAllDates(text) {
  const t = gujDigits(text); const out = [];
  for (const m of t.matchAll(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})/g)) { const v = iso(+m[3], +m[2] - 1, +m[1]); if (v) out.push(v); }
  for (const m of t.matchAll(/(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[a-z]*\s+(20\d{2})/gi)) { const v = iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]); if (v) out.push(v); }
  for (const m of t.matchAll(/(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})/gi)) { const v = iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]); if (v) out.push(v); }
  return [...new Set(out)].sort();
}
function stripTags(s) { return String(s).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim(); }
function classify(text, section) {
  const t = text.toLowerCase();
  if (section === 'call-letter' || /call[\s-]?letter|hall ticket|admit card|કોલ લેટર|પ્રવેશપત્ર|પ્રવેશ પત્ર/.test(t)) return 'call-letter';
  if (/answer[\s-]?key|provisional key|final key|જવાબ કુંડળી/.test(t)) return 'answer-key';
  if (/result|merit list|selection list|પરિણામ|મેરીટ|પસંદગી યાદી/.test(t)) return 'result';
  if (section === 'current' || /advertisement|jaherat|ભરતી|જાહેરાત|recruitment/.test(t)) return 'new-bharti';
  if (/last date|closing date|અંતિમ તારીખ|છેલ્લી તારીખ/.test(t)) return 'last-date';
  return 'new-bharti';
}
function sectionAt(html, index) {
  const before = html.slice(0, index).toLowerCase();
  const marks = [['current', before.lastIndexOf('current advertisement')], ['call-letter', Math.max(before.lastIndexOf('examination call letter'), before.lastIndexOf('call letter / preference'))], ['notice', before.lastIndexOf('notice board')], ['latest', Math.max(before.lastIndexOf('latest update'), before.lastIndexOf('latest news'))]];
  marks.sort((a, b) => b[1] - a[1]);
  return marks[0][1] >= 0 ? marks[0][0] : null;
}
const KEYWORDS = /(bharti|recruitment|advertisement|jaherat|result|call|answer|merit|exam|selection|ભરતી|જાહેરાત|પરિણામ|પરીક્ષા|પ્રવેશપત્ર|મેરીટ|પસંદગી|સૂચના|અરજી)/i;
const SKIP = /^(home|about|contact|login|register|registration|sitemap|view all|read more|download|fees|upload|other application|online application|call letter \/ preference|privacy|terms|copyright|disclaimer|help|search)$/i;
function extractItems(src, html) {
  const items = [];
  const linkRe = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null) {
    const href = m[1].trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
    let officialUrl;
    try { officialUrl = new URL(href, src.url).href; } catch { continue; }
    if (!/^https:\/\/([a-z0-9-]+\.)*gujarat\.gov\.in(\/|$)/i.test(officialUrl)) continue;
    const ctxStart = Math.max(html.lastIndexOf('<tr', m.index), html.lastIndexOf('<li', m.index));
    const ctxEndTr = html.indexOf('</tr>', m.index); const ctxEndLi = html.indexOf('</li>', m.index);
    const ctxEnd = [ctxEndTr, ctxEndLi].filter(v => v > m.index).sort((a, b) => a - b)[0];
    const context = (ctxStart >= 0 && ctxEnd > m.index && ctxEnd - ctxStart < 4000) ? stripTags(html.slice(ctxStart, ctxEnd)) : '';
    let title = stripTags(m[2]).replace(/\bnew\b/gi, '').replace(/\s+/g, ' ').trim();
    const fullText = (context && context.length > title.length ? context : title).replace(/\bnew\b/gi, '').replace(/\s+/g, ' ').trim();
    if (title.length < 12) title = fullText;
    if (title.length < 15 || title.length > 400 || SKIP.test(title)) continue;
    const section = sectionAt(html, m.index);
    if (!KEYWORDS.test(fullText) && section !== 'current' && section !== 'call-letter') continue;
    const dates = parseAllDates(fullText);
    const isCurrent = section === 'current';
    let postedDate = null, lastDate = null, examDate = null;
    if (isCurrent && dates.length >= 2) { postedDate = dates[0]; lastDate = dates[dates.length - 1]; }
    else if (isCurrent && dates.length === 1) { lastDate = dates[0]; }
    else if (dates.length) { postedDate = dates[0]; }
    if (/પરીક્ષા|exam/i.test(fullText)) {
      const future = dates.filter(d => d >= TODAY);
      if (future.length) examDate = future[0];
    }
    if (isCurrent && lastDate && lastDate < TODAY) continue;
    let category = classify(fullText, section);
    const in5 = examDate && examDate >= TODAY && (new Date(examDate) - new Date(TODAY)) / 86400000 <= 5;
    const lastSoon = lastDate && lastDate >= TODAY && (new Date(lastDate) - new Date(TODAY)) / 86400000 <= 7;
    if (lastSoon && category === 'new-bharti') category = 'last-date';
    const descParts = [];
    if (isCurrent) descParts.push('OJAS par haal arji chalu chhe (ongoing recruitment - form bharai rahya chhe).');
    if (category === 'call-letter') descParts.push('Call letter / praveshpatra bahar padyu chhe - official link parthi download karo.');
    if (examDate) descParts.push(`Pariksha tarikh: ${examDate}${in5 ? ' (aagami 5 divas ma pariksha chhe!)' : ''}`);
    if (lastDate) descParts.push(`Arji ni chhelli tarikh: ${lastDate}`);
    const cleanTitle = title.replace(/\s*\(\d{1,2}[\/\-.]\d{1,2}[\/\-.]20\d{2}.*$/, '').slice(0, 300).trim();
    const id = crypto.createHash('sha1').update(src.board + '|' + officialUrl + '|' + cleanTitle).digest('hex').slice(0, 12);
    items.push({ id, title: cleanTitle, category, exam: null, board: src.board, postedDate, lastDate, examDate, description: descParts.join(' '), officialUrl });
  }
  return items;
}
async function main() {
  let previous = { updatedAt: null, items: [] };
  try { previous = JSON.parse(await fs.readFile(OUT_FILE, 'utf8')); } catch {}
  const found = []; let successCount = 0;
  for (const src of SOURCES) {
    try {
      const res = await fetch(src.url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'gu,en;q=0.9' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) { console.error(`[${src.board}] HTTP ${res.status} - skipped.`); continue; }
      const html = await res.text();
      const items = extractItems(src, html);
      successCount++;
      console.log(`[${src.board}] OK - ${items.length} items extracted.`);
      found.push(...items);
    } catch (e) { console.error(`[${src.board}] Fetch failed: ${e.message} - skipped.`); }
  }
  const byId = new Map();
  const pool = found.length ? found : (previous.items || []);
  for (const it of pool) if (it && it.id && it.title && it.officialUrl) byId.set(it.id, it);
  const rank = (it) => {
    if (it.examDate && it.examDate >= TODAY && (new Date(it.examDate) - new Date(TODAY)) / 86400000 <= 5) return 0;
    if (it.category === 'call-letter') return 1;
    if (it.lastDate && it.lastDate >= TODAY) return 2;
    return 3;
  };
  const items = [...byId.values()].sort((a, b) => rank(a) - rank(b) || String(a.lastDate || a.examDate || '9999').localeCompare(String(b.lastDate || b.examDate || '9999')) || String(b.postedDate || '').localeCompare(String(a.postedDate || ''))).slice(0, 100);
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), items }, null, 2) + '\n', 'utf8');
  const byCat = {};
  for (const it of items) byCat[it.category] = (byCat[it.category] || 0) + 1;
  console.log(`data/news.json updated: ${items.length} items (${found.length} freshly found, ${successCount}/${SOURCES.length} sources OK) categories=${JSON.stringify(byCat)}`);
  if (!successCount) { console.error('All official sources failed; previous news preserved.'); process.exitCode = 1; }
}
main().catch(e => { console.error('Unexpected error:', e); process.exit(1); });
