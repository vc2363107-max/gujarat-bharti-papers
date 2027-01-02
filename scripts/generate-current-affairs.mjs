import fs from 'node:fs/promises';
import path from 'node:path';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const API_KEY = process.env.GEMINI_API_KEY;
const OUT_FILE = path.join(process.cwd(), 'data', 'current-affairs.json');
function getISTDateString() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
async function main() {
  if (!API_KEY) { console.error('ERROR: GEMINI_API_KEY secret is missing.'); process.exit(1); }
  const date = getISTDateString();
  const prompt = `You are creating daily current affairs STRICTLY for Gujarat, India for date ${date} (IST) for students preparing for Gujarat government exams (Police Constable, PSI, CCE, Talati, GPSC, GSSSB, TET/TAT). Return ONLY valid JSON (no markdown fences, no commentary) in EXACTLY this schema: {"date":"${date}","generatedAt":"<ISO timestamp>","items":[{"title":"...","summary":"2-3 sentences","source":"Official department/board name if known, else 'Gujarat Government'","mcqs":[{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}]}]} Rules: 8-10 items, GUJARAT ONLY (Gujarat government schemes, appointments, awards, sports, culture, economy, districts); NO national/international filler; each item exactly 1 MCQ with 4 options and correctIndex 0-3; mix Gujarati + English as appropriate for Gujarat exam students; do not invent specific dates, vacancy numbers or results you are unsure of - keep uncertain items general and educational.`;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${API_KEY}`;
  let res;
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, responseMimeType: 'application/json' } }) }); }
  catch (e) { console.error('Network error calling Gemini API:', e.message); process.exit(1); }
  if (!res.ok) { console.error(`Gemini API error ${res.status}:`, (await res.text()).slice(0, 500)); process.exit(1); }
  const data = await res.json();
  let text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { console.error('Failed to parse Gemini JSON:', e.message); process.exit(1); }
  const items = Array.isArray(parsed.items) ? parsed.items.filter(it => it && it.title && it.summary && Array.isArray(it.mcqs) && it.mcqs.length && it.mcqs.every(m => m.question && Array.isArray(m.options) && m.options.length === 4 && Number.isInteger(m.correctIndex) && m.correctIndex >= 0 && m.correctIndex <= 3)) : [];
  if (items.length < 5) { console.error(`Validation failed: only ${items.length} valid items. Previous file preserved.`); process.exit(1); }
  const output = { date, generatedAt: new Date().toISOString(), items: items.slice(0, 10) };
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${output.items.length} Gujarat current-affairs items for ${date} to data/current-affairs.json`);
}
main().catch(e => { console.error('Unexpected error:', e); process.exit(1); });
