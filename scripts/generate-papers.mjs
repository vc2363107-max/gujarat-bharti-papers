// Gujarat Bharti daily paper generator.
// Key comes ONLY from the GEMINI_API_KEY GitHub Actions secret (env var).
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) { console.error("GEMINI_API_KEY secret is missing"); process.exit(1); }
const MODEL = process.env.GEMINI_MODEL ||  "gemini-3.5-flash-lite";

const EXAMS = {
  constable: { name: "Police Constable (LRD)", count: 200, marks: 200, minutes: 180, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Current Affairs, Constitution, Computer" },
  psi: { name: "PSI Paper 1", count: 200, marks: 200, minutes: 180, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Current Affairs, Constitution, Computer" },
  cce: { name: "CCE Prelims (Bin Sachivalay Clerk)", count: 100, marks: 100, minutes: 60, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Current Affairs, Computer" },
  talati: { name: "Talati cum Mantri", count: 100, marks: 100, minutes: 60, negative: -0.30, subjects: "Gujarati, Maths, Reasoning, GK, Panchayat, Current Affairs" },
  gpsc: { name: "GPSC Prelims GS", count: 200, marks: 200, minutes: 180, negative: -0.30, subjects: "History, Geography, Polity, Economy, Science, Environment, Current Affairs, Reasoning" },
  gsssb: { name: "GSSSB Clerical & Technical", count: 100, marks: 100, minutes: 60, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Current Affairs, Computer" },
  tet: { name: "TET", count: 150, marks: 150, minutes: 120, negative: 0, subjects: "Child Pedagogy, Gujarati, English, Maths, Science, Social Science" },
  forest: { name: "Forest Guard", count: 100, marks: 200, minutes: 120, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Environment, Wildlife" },
  gram_sevak: { name: "Gram Sevak", count: 100, marks: 100, minutes: 60, negative: -0.30, subjects: "Agriculture, Animal Husbandry, Rural Development, Gujarati, Maths, GK" },
  mphw_fhw: { name: "MPHW/FHW", count: 200, marks: 200, minutes: 180, negative: -0.25, subjects: "General Knowledge, Maths, Reasoning, Gujarati, Health, Anatomy, Nutrition, Diseases" },
  jr_clerk: { name: "Junior Clerk (Panchayat)", count: 100, marks: 100, minutes: 60, negative: -0.30, subjects: "Gujarati, English, Maths, Reasoning, GK, Computer" },
  other: { name: "High Court/GSRTC/Vidyut Sahayak", count: 100, marks: 100, minutes: 90, negative: -0.25, subjects: "Gujarati, English, Maths, Reasoning, GK, Current Affairs, Computer" }
};

const nowIST = new Date(Date.now() + (5.5 * 60 - new Date().getTimezoneOffset()) * 60000);
const date = nowIST.toISOString().slice(0, 10);
const shift = (process.env.SHIFT || (nowIST.getHours() < 12 ? "morning" : "evening")).toLowerCase();
const examInput = (process.env.EXAM || "all").toLowerCase();
const countOverride = parseInt(process.env.COUNT || "0", 10) || 0;
const examIds = examInput === "all" ? Object.keys(EXAMS) : [examInput];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function gemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, responseMimeType: "application/json" }
      })
    });
    if (res.ok) {
      const json = await res.json();
      const text = json.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
      return JSON.parse(text);
    }
    const body = await res.text();
    console.warn(`Gemini attempt ${attempt} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
    if (res.status !== 429 && res.status < 500) throw new Error(`Gemini HTTP ${res.status}`);
    await sleep(attempt * 20000);
  }
  throw new Error("Gemini retries exhausted (free-tier quota?)");
}

function valid(q) {
  return q && typeof q.question === "string" && q.question.length > 5
    && Array.isArray(q.options) && q.options.length === 4
    && q.options.every(o => typeof o === "string" && o.trim())
    && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3
    && typeof q.explanation === "string" && q.explanation.length > 3;
}

async function generatePaper(examId) {
  const exam = EXAMS[examId];
  if (!exam) throw new Error(`Unknown exam: ${examId}`);
  const total = countOverride > 0 ? countOverride : exam.count;
  const questions = [];
  const seen = new Set();
  while (questions.length < total) {
    const need = Math.min(25, total - questions.length);
    const prompt = `Create exactly ${need} NEW Gujarati-language MCQ questions for Gujarat government exam "${exam.name}" (${shift} paper, ${date}). Subjects to mix: ${exam.subjects}. Previous-year + latest pattern level. Avoid these already-used questions: ${JSON.stringify([...seen].slice(-40))}. Return ONLY a JSON array. Each item: {"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"short Gujarati explanation","subject":"..."}. Exactly one correct answer, 4 distinct options, no Option E in options (website adds it).`;
    const batch = await gemini(prompt);
    if (!Array.isArray(batch)) throw new Error("Gemini did not return an array");
    for (const q of batch) {
      if (!valid(q) || seen.has(q.question)) continue;
      seen.add(q.question);
      questions.push(q);
      if (questions.length >= total) break;
    }
    console.log(`${examId}: ${questions.length}/${total}`);
    await sleep(4000); // free-tier friendly pacing
  }
  const paper = { examId, examName: exam.name, date, shift, generatedAt: new Date().toISOString(), totalQuestions: total, totalMarks: exam.marks, durationMinutes: exam.minutes, negativeMarking: exam.negative, questions };
  const dir = path.join("data", examId);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${date}-${shift}.json`);
  await writeFile(file, JSON.stringify(paper, null, 2) + "\n");
  console.log(`Wrote ${file}`);
  return { examId, date, shift, file, totalQuestions: total };
}

const results = [];
for (const id of examIds) {
  try { results.push(await generatePaper(id)); }
  catch (e) { console.error(`${id} FAILED: ${e.message}`); }
}
if (!results.length) process.exit(1);

let index = { papers: [] };
if (existsSync("data/index.json")) {
  try { index = JSON.parse(await readFile("data/index.json", "utf8")); } catch {}
}
const key = p => `${p.examId}|${p.date}|${p.shift}`;
const map = new Map((index.papers || []).map(p => [key(p), p]));
for (const r of results) map.set(key(r), r);
index = { updatedAt: new Date().toISOString(), papers: [...map.values()].sort((a, b) => key(a).localeCompare(key(b))) };
await mkdir("data", { recursive: true });
await writeFile("data/index.json", JSON.stringify(index, null, 2) + "\n");
console.log(`Done: ${results.length} paper(s)`);
