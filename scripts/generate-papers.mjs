// Gujarat Bharti daily paper + quiz bank generator.
// Key comes ONLY from the GEMINI_API_KEY GitHub Actions secret (env var).
// Twice daily (morning/evening IST): papers for 12 exams + fresh quiz bank
// (150/category: 50 easy + 50 medium + 50 hard; site serves 100Q/120min run
// weighted by difficulty). EXAM=quiz = quiz only (manual test). EXAM=all =
// papers + quiz. A quiz category file is replaced ONLY after a full validated
// 150-question bank; on failure/quota the last good bank is kept and logged.
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) { console.error("GEMINI_API_KEY secret is missing"); process.exit(1); }
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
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
const QUIZ_CATEGORIES = {
gk: { name: "GK (General Knowledge)", topics: "India, Constitution, science, geography, sports, awards, current affairs basics" },
history: { name: "History", topics: "ancient, medieval and modern Indian history, freedom movement, Gujarat history" },
tech: { name: "Tech (Technology)", topics: "computer basics, internet, mobile, cyber safety, digital services, space and new technology" },
gujarat_gk: { name: "Gujarat GK", topics: "Gujarat history, geography, rivers, districts, culture, festivals, administration, famous personalities" }
};
const QUIZ_PER_DIFFICULTY = 50;
const nowIST = new Date(Date.now() + (5.5 * 60 - new Date().getTimezoneOffset()) * 60000);
const date = nowIST.toISOString().slice(0, 10);
const shift = (process.env.SHIFT || (nowIST.getHours() < 12 ? "morning" : "evening")).toLowerCase();
const examInput = (process.env.EXAM || "all").toLowerCase();
const countOverride = parseInt(process.env.COUNT || "0", 10) || 0;
const examIds = examInput === "all" ? Object.keys(EXAMS) : examInput === "quiz" ? [] : [examInput];
const wantQuiz = examInput === "all" || examInput === "quiz";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function gemini(prompt) {
const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
for (let attempt = 1; attempt <= 4; attempt++) {
const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.7, responseMimeType: "application/json" } }) });
if (res.ok) { const json = await res.json(); const text = json.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || ""; return JSON.parse(text); }
const body = await res.text();
console.warn(`Gemini attempt ${attempt} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
if (res.status !== 429 && res.status < 500) throw new Error(`Gemini HTTP ${res.status}`);
await sleep(attempt * 20000);
}
throw new Error("Gemini retries exhausted (free-tier quota?)");
}
function valid(q) {
return q && typeof q.question === "string" && q.question.length > 5 && Array.isArray(q.options) && q.options.length === 4 && q.options.every(o => typeof o === "string" && o.trim()) && new Set(q.options.map(o => o.trim())).size === 4 && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3 && typeof q.explanation === "string" && q.explanation.length > 3;
}
async function generatePaper(examId) {
const exam = EXAMS[examId];
if (!exam) throw new Error(`Unknown exam: ${examId}`);
const total = countOverride > 0 ? countOverride : exam.count;
const questions = []; const seen = new Set(); let batches = 0;
while (questions.length < total) {
if (++batches > 40) throw new Error(`${examId}: too many short batches (${questions.length}/${total})`);
const need = Math.min(25, total - questions.length);
const prompt = `Create exactly ${need} NEW Gujarati-language MCQ questions for Gujarat government exam "${exam.name}" (${shift} paper, ${date}). Subjects to mix: ${exam.subjects}. Previous-year + latest pattern level. Avoid these already-used questions: ${JSON.stringify([...seen].slice(-40))}. Return ONLY a JSON array. Each item: {"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"short Gujarati explanation","subject":"..."}. Exactly one correct answer, 4 distinct options, no Option E in options (website adds it). Factually correct only.`;
const batch = await gemini(prompt);
if (!Array.isArray(batch)) throw new Error("Gemini did not return an array");
for (const q of batch) { if (!valid(q) || seen.has(q.question)) continue; seen.add(q.question); questions.push(q); if (questions.length >= total) break; }
console.log(`${examId}: ${questions.length}/${total}`);
await sleep(4000);
}
const paper = { examId, examName: exam.name, date, shift, generatedAt: new Date().toISOString(), totalQuestions: total, totalMarks: exam.marks, durationMinutes: exam.minutes, negativeMarking: exam.negative, questions };
const dir = path.join("data", examId);
await mkdir(dir, { recursive: true });
const file = path.join(dir, `${date}-${shift}.json`);
await writeFile(file, JSON.stringify(paper, null, 2) + "\n");
console.log(`Wrote ${file}`);
return { examId, date, shift, file, totalQuestions: total };
}
async function generateQuizCategory(catId) {
const cat = QUIZ_CATEGORIES[catId];
const questions = []; const seen = new Set();
for (const difficulty of ["easy", "medium", "hard"]) {
let got = 0; let batches = 0;
while (got < QUIZ_PER_DIFFICULTY) {
if (++batches > 12) throw new Error(`quiz ${catId}/${difficulty}: only ${got}/${QUIZ_PER_DIFFICULTY} valid questions`);
const need = Math.min(25, QUIZ_PER_DIFFICULTY - got);
const prompt = `Create exactly ${need} NEW Gujarati-language ${difficulty}-difficulty MCQ quiz questions, category "${cat.name}" (topics: ${cat.topics}), for a Gujarat students quiz app (${shift} bank, ${date}). Avoid these already-used questions: ${JSON.stringify([...seen].slice(-40))}. Return ONLY a JSON array. Each item: {"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"one-line Gujarati explanation","difficulty":"${difficulty}"}. Exactly one correct answer, 4 distinct options, factually correct only, no repeated questions.`;
const batch = await gemini(prompt);
if (!Array.isArray(batch)) throw new Error("Gemini did not return an array");
for (const q of batch) { if (!valid(q) || seen.has(q.question)) continue; seen.add(q.question); questions.push({ question: q.question, options: q.options, correctIndex: q.correctIndex, explanation: q.explanation, difficulty }); got++; if (got >= QUIZ_PER_DIFFICULTY) break; }
console.log(`quiz ${catId}/${difficulty}: ${got}/${QUIZ_PER_DIFFICULTY}`);
await sleep(4000);
}
}
const counts = { easy: 0, medium: 0, hard: 0 };
for (const q of questions) counts[q.difficulty]++;
if (questions.length !== QUIZ_PER_DIFFICULTY * 3 || counts.easy !== QUIZ_PER_DIFFICULTY || counts.medium !== QUIZ_PER_DIFFICULTY || counts.hard !== QUIZ_PER_DIFFICULTY || !questions.every(valid)) throw new Error(`quiz ${catId}: bank validation failed (${questions.length}, ${JSON.stringify(counts)}); keeping last good bank`);
const bank = { category: catId, categoryName: cat.name, date, shift, generatedAt: new Date().toISOString(), totalQuestions: questions.length, questions };
await mkdir(path.join("data", "quiz"), { recursive: true });
const file = path.join("data", "quiz", `${catId}.json`);
await writeFile(file, JSON.stringify(bank, null, 2) + "\n");
console.log(`Wrote ${file} (${questions.length} questions)`);
return { category: catId, file, totalQuestions: questions.length, date, shift };
}
async function writeQuizIndex() {
const categories = {};
for (const catId of Object.keys(QUIZ_CATEGORIES)) {
const file = path.join("data", "quiz", `${catId}.json`);
if (!existsSync(file)) continue;
try { const bank = JSON.parse(await readFile(file, "utf8")); categories[catId] = { file: `data/quiz/${catId}.json`, totalQuestions: bank.questions?.length || 0, date: bank.date || null, shift: bank.shift || null, generatedAt: bank.generatedAt || null }; } catch (e) { console.warn(`quiz index: cannot read ${file}: ${e.message}`); }
}
await mkdir(path.join("data", "quiz"), { recursive: true });
await writeFile(path.join("data", "quiz", "index.json"), JSON.stringify({ updatedAt: new Date().toISOString(), date, shift, categories }, null, 2) + "\n");
console.log(`Quiz index: ${JSON.stringify(categories)}`);
return categories;
}
const results = [];
for (const id of examIds) { try { results.push(await generatePaper(id)); } catch (e) { console.error(`${id} FAILED: ${e.message}`); } }
let quizOk = 0;
if (wantQuiz) {
for (const catId of Object.keys(QUIZ_CATEGORIES)) { try { await generateQuizCategory(catId); quizOk++; } catch (e) { console.error(`quiz ${catId} FAILED (last good bank kept): ${e.message}`); } }
await writeQuizIndex();
console.log(`Quiz bank: ${quizOk}/4 categories refreshed`);
}
if (!results.length && !quizOk) process.exit(1);
if (results.length) {
let index = { papers: [] };
if (existsSync("data/index.json")) { try { index = JSON.parse(await readFile("data/index.json", "utf8")); } catch {} }
const key = p => `${p.examId}|${p.date}|${p.shift}`;
const map = new Map((index.papers || []).map(p => [key(p), p]));
for (const r of results) map.set(key(r), r);
index = { updatedAt: new Date().toISOString(), papers: [...map.values()].sort((a, b) => key(a).localeCompare(key(b))) };
await mkdir("data", { recursive: true });
await writeFile("data/index.json", JSON.stringify(index, null, 2) + "\n");
}
console.log(`Done: ${results.length} paper(s), quiz categories refreshed: ${quizOk}`);
