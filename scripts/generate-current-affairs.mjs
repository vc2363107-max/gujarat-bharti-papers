import fs from 'node:fs/promises';
import path from 'node:path';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct';
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const OUT_FILE = path.join(process.cwd(), 'data', 'current-affairs.json');
function getISTDateString() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function buildPrompt(date) {
  return `You are creating daily current affairs STRICTLY for Gujarat, India for date ${date} (IST) for students preparing for Gujarat government exams (Police Constable, PSI, CCE, Talati, GPSC, GSSSB, TET/TAT). LANGUAGE RULE (MOST IMPORTANT): ALL content MUST be written ONLY in GUJARATI language using GUJARATI SCRIPT (ગુજરાતી લિપિ) - every title, every summary, every MCQ question, every option and every explanation must be in Gujarati script. Do NOT write titles/summaries/questions/options/explanations in English. English words are allowed only inside proper nouns/abbreviations where unavoidable (e.g. GSECL, GPSC), and even then prefer Gujarati. Return ONLY valid JSON (no markdown fences, no commentary) in EXACTLY this schema: {"date":"${date}","generatedAt":"<ISO timestamp>","items":[{"title":"ગુજરાતીમાં શીર્ષક","summary":"ગુજરાતીમાં 2-3 વાક્યોમાં સારાંશ","source":"સંબંધિત વિભાગ/બોર્ડનું નામ ગુજરાતીમાં","mcqs":[{"question":"ગુજરાતીમાં પ્રશ્ન?","options":["વિકલ્પ 1","વિકલ્પ 2","વિકલ્પ 3","વિકલ્પ 4"],"correctIndex":0,"explanation":"ગુજરાતીમાં સમજૂતી"}]}]} Rules: 8-10 items, GUJARAT ONLY news (Gujarat government schemes, appointments, awards, sports, culture, economy, districts); NO national/international filler; each item exactly 1 MCQ with 4 Gujarati options and correctIndex 0-3; do not invent specific dates, vacancy numbers or results you are unsure of - keep uncertain items general and educational, still fully in Gujarati.`;
}
function parseAndValidate(text) {
  const clean = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = clean.indexOf('{'); const end = clean.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object found in model output');
  const parsed = JSON.parse(clean.slice(start, end + 1));
  const hasGujarati = (s) => /[\u0A80-\u0AFF]/.test(String(s || ''));
  const items = Array.isArray(parsed.items) ? parsed.items.filter(it => it && hasGujarati(it.title) && hasGujarati(it.summary) && Array.isArray(it.mcqs) && it.mcqs.length && it.mcqs.every(m => hasGujarati(m.question) && Array.isArray(m.options) && m.options.length === 4 && m.options.every(o => hasGujarati(o)) && Number.isInteger(m.correctIndex) && m.correctIndex >= 0 && m.correctIndex <= 3)) : [];
  if (items.length < 5) throw new Error(`Validation failed: only ${items.length} valid Gujarati items`);
  return items.slice(0, 10);
}
async function tryGemini(prompt) {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY secret is missing');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, responseMimeType: 'application/json' } }) });
  if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
}
async function tryNvidia(prompt) {
  if (!NVIDIA_API_KEY) throw new Error('NVIDIA_API_KEY secret is missing');
  const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${NVIDIA_API_KEY}` }, body: JSON.stringify({ model: NVIDIA_MODEL, messages: [{ role: 'system', content: 'You output only valid JSON. All human-readable content must be in Gujarati language (Gujarati script).' }, { role: 'user', content: prompt }], temperature: 0.4, max_tokens: 6000 }) });
  if (!res.ok) throw new Error(`NVIDIA API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}
async function main() {
  const date = getISTDateString();
  const prompt = buildPrompt(date);
  let items = null; let provider = '';
  try { items = parseAndValidate(await tryGemini(prompt)); provider = 'Gemini'; }
  catch (e) {
    console.error('Gemini failed, trying NVIDIA backup:', e.message);
    try { items = parseAndValidate(await tryNvidia(prompt)); provider = 'NVIDIA'; }
    catch (e2) { console.error('NVIDIA backup also failed:', e2.message); console.error('Previous current-affairs file preserved.'); process.exit(1); }
  }
  const output = { date, generatedAt: new Date().toISOString(), items };
  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${output.items.length} GUJARATI Gujarat current-affairs items for ${date} via ${provider} to data/current-affairs.json`);
}
main().catch(e => { console.error('Unexpected error:', e); process.exit(1); });
