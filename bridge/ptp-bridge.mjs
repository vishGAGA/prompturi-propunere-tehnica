#!/usr/bin/env node
/**
 * Punte locală între pagina de prompturi și Claude Code (abonamentul tău).
 *
 * Pornire:   node bridge/ptp-bridge.mjs
 * Apoi:      deschide http://localhost:8791
 *
 * Nu are nevoie de cheie API: apelează CLI-ul `claude`, care este autentificat
 * cu abonamentul tău. Serverul ascultă DOAR pe 127.0.0.1 (nu e accesibil din rețea).
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// Modulele servite: fiecare pagină se salvează în propriul fișier, ca „salvarea
// definitivă” din modulul Proiectare + Execuție să nu suprascrie modulul Proiectare.
const PAGINI = { "index.html": join(HERE, "..", "index.html"), "pe.html": join(HERE, "..", "pe.html") };
const INDEX = PAGINI["index.html"];
const EXTRACTOR = join(HERE, "extract.py");
const PORT = Number(process.env.PTP_PORT || 8791);
const CLAUDE = process.env.PTP_CLAUDE_BIN || "claude";
const PYTHON = process.env.PTP_PYTHON || "python3";
const MODEL_DEFAULT = process.env.PTP_MODEL || "opus";
// O îmbunătățire durează de obicei 30–60 s. Un apel care trece de 3 minute e agățat,
// iar cu doar 2 sloturi două astfel de apeluri blocau puntea 10 minute, timp în care
// pagina primea „Prea multe cereri simultane”.
const TIMEOUT_MS = Number(process.env.PTP_TIMEOUT_MS || 180000);
const MAX_CONCURRENT = 2;
const MAX_UPLOAD = Number(process.env.PTP_MAX_UPLOAD || 600 * 1024 * 1024); // 600 MB

let inFlight = 0;
// Apelurile în curs, ca să se poată vedea și opri cele agățate (vezi /health și /api/reset)
const active = new Map();   // id -> {t0, child}
let urmatorulId = 1;
const joburi = new Map();   // jobId -> {stare, pagina, total, mod, rezultat, eroare, nume}

function cors(res, req) {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-filename");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Access-Control-Max-Age", "86400");
}
function json(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

/** Rulează `claude -p` fără unelte (doar generare de text) și întoarce răspunsul. */
function runClaude({ system, prompt, model }) {
  return new Promise((resolve, reject) => {
    const args = [
      "-p",
      "--output-format", "json",
      "--model", model || MODEL_DEFAULT,
      "--disallowed-tools", "Bash Edit Write Read Glob Grep WebSearch WebFetch Task NotebookEdit",
      "--max-turns", "1",
    ];
    if (system) args.push("--append-system-prompt", system);

    const child = spawn(CLAUDE, args, {
      cwd: HERE,
      env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: "ptp-bridge" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const idApel = urmatorulId++;
    active.set(idApel, { t0: Date.now(), child });
    const gata = () => active.delete(idApel);

    let out = "", err = "", done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true; gata(); child.kill("SIGKILL");
      reject(new Error("Claude nu a răspuns în " + Math.round(TIMEOUT_MS / 1000)
        + " s. Cel mai probabil Claude Code nu mai e autentificat: deschide un Terminal, rulează `claude`, autentifică-te, apoi încearcă din nou."));
    }, TIMEOUT_MS);

    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { err += d; });
    child.on("error", e => {
      if (done) return; done = true; clearTimeout(timer); gata();
      reject(new Error(e.code === "ENOENT"
        ? "Nu găsesc comanda `claude`. Instalează Claude Code sau setează PTP_CLAUDE_BIN cu calea completă."
        : e.message));
    });
    child.on("close", () => {
      if (done) return; done = true; clearTimeout(timer); gata();
      let data;
      try { data = JSON.parse(out); }
      catch { return reject(new Error("Răspuns neinterpretabil de la CLI: " + (out || err || "gol").slice(0, 300))); }
      if (data.is_error || data.subtype !== "success") {
        const msg = String(data.result || "eroare necunoscută");
        if (/401|revoked|authenticate|Unauthorized/i.test(msg)) {
          return reject(new Error("AUTH: Claude Code nu mai este autentificat. Deschide un Terminal, rulează comanda `claude`, autentifică-te cu abonamentul tău (/login), apoi încearcă din nou."));
        }
        return reject(new Error(msg));
      }
      const text = String(data.result || "").trim();
      if (!text) return reject(new Error("Răspuns gol de la Claude."));
      resolve({ text, model: data.modelUsage ? Object.keys(data.modelUsage)[0] : (model || MODEL_DEFAULT) });
    });

    child.stdin.end(prompt);
  });
}

/** Extrage textul dintr-un fișier, cu OCR pentru paginile scanate. Rulează în fundal, cu progres. */
function porneste_extragere(jobId, cale, nume) {
  const job = { stare: "ruleaza", nume, pagina: 0, total: 0, mod: "", rezultat: null, eroare: null, la: Date.now() };
  joburi.set(jobId, job);
  const child = spawn(PYTHON, [EXTRACTOR, cale], { cwd: HERE, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", errBuf = "";
  child.stdout.on("data", d => { out += d; });
  child.stderr.on("data", d => {
    errBuf += d;
    const linii = errBuf.split("\n"); errBuf = linii.pop();
    for (const l of linii) {
      const t = l.match(/^TOTAL (\d+)/);
      if (t) { job.total = Number(t[1]); continue; }
      const p = l.match(/^PROGRES (\d+)\/(\d+) (\w+)/);
      if (p) { job.pagina = Number(p[1]); job.total = Number(p[2]); job.mod = p[3]; continue; }
      const e = l.match(/^EROARE (.+)/);
      if (e) job.eroare = e[1];
      const a = l.match(/^AVERTISMENT (.+)/);
      if (a) console.log("   ⚠ " + a[1]);
    }
  });
  child.on("error", e => {
    job.stare = "eroare";
    job.eroare = e.code === "ENOENT"
      ? "Nu găsesc python3. Instalează-l sau setează PTP_PYTHON cu calea completă."
      : e.message;
    unlink(cale).catch(() => {});
  });
  child.on("close", code => {
    unlink(cale).catch(() => {});
    if (job.stare === "eroare") return;
    if (code !== 0) {
      job.stare = "eroare";
      job.eroare = job.eroare || ("extractorul s-a oprit cu codul " + code);
      console.error("   ✖ " + nume + ": " + job.eroare);
      return;
    }
    try {
      const d = JSON.parse(out);
      const text = (d.continut || []).map(x => "[pagina " + x.p + "]\n" + x.text).join("\n\n");
      job.rezultat = { text, pagini: d.pagini, paginiOcr: d.paginiOcr, metoda: d.metoda, limbi: d.limbi, caractere: text.length };
      job.stare = "gata";
      console.log(`   ✓ ${nume}: ${d.pagini} pagini (${d.paginiOcr} prin OCR), ${text.length} caractere`);
    } catch (e) {
      job.stare = "eroare";
      job.eroare = "răspuns neinterpretabil de la extractor";
      console.error("   ✖ " + nume + ": " + e.message);
    }
  });
}

const server = createServer(async (req, res) => {
  cors(res, req);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/health") {
    const acum = Date.now();
    return json(res, 200, {
      ok: true, service: "ptp-bridge", model: MODEL_DEFAULT, inFlight, max: MAX_CONCURRENT,
      extragere: true, maxUpload: MAX_UPLOAD, timeout: TIMEOUT_MS,
      apeluri: [...active.entries()].map(([id, a]) => ({ id, secunde: Math.round((acum - a.t0) / 1000) })),
    });
  }

  // Oprește apelurile în curs și eliberează sloturile — pentru cazul în care CLI-ul rămâne agățat
  if (url.pathname === "/api/reset" && req.method === "POST") {
    const oprite = [];
    for (const [id, a] of active) {
      oprite.push({ id, secunde: Math.round((Date.now() - a.t0) / 1000) });
      try { a.child.kill("SIGKILL"); } catch {}
    }
    console.log(`↺ reset cerut: am oprit ${oprite.length} apel(uri) în curs`);
    return json(res, 200, { ok: true, oprite });
  }

  // Încărcare fișier pentru extragere text + OCR
  if (url.pathname === "/api/extract" && req.method === "POST") {
    const nume = decodeURIComponent(req.headers["x-filename"] || "document");
    const ext = (nume.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const dir = join(tmpdir(), "ptp-extract");
    await mkdir(dir, { recursive: true }).catch(() => {});
    const jobId = randomUUID();
    const cale = join(dir, jobId + "." + ext);
    const ws = createWriteStream(cale);
    let octeti = 0, prea_mare = false;
    req.on("data", c => {
      octeti += c.length;
      if (octeti > MAX_UPLOAD && !prea_mare) { prea_mare = true; req.destroy(); ws.destroy(); }
    });
    req.pipe(ws);
    ws.on("finish", () => {
      if (prea_mare) { unlink(cale).catch(() => {}); return json(res, 413, { error: "Fișier prea mare (peste " + Math.round(MAX_UPLOAD / 1048576) + " MB)." }); }
      console.log(`→ extrag „${nume}" (${(octeti / 1048576).toFixed(1)} MB)…`);
      porneste_extragere(jobId, cale, nume);
      json(res, 200, { jobId });
    });
    ws.on("error", e => { unlink(cale).catch(() => {}); json(res, 500, { error: "nu pot salva fișierul temporar: " + e.message }); });
    return;
  }

  // Salvarea definitivă a paginii: rescrie fișierul modulului cu descrierile consolidate
  if (url.pathname === "/api/save-html" && req.method === "POST") {
    const nume = String(req.headers["x-fisier"] || "index.html");
    const cale = PAGINI[nume];
    if (!cale) return json(res, 400, { error: `fișier necunoscut: ${nume} (acceptate: ${Object.keys(PAGINI).join(", ")})` });
    let html = "";
    req.on("data", c => { html += c; if (html.length > 200e6) req.destroy(); });
    req.on("end", async () => {
      if (!html.includes("/*__PAYLOAD__*/") || html.length < 50000)
        return json(res, 400, { error: "conținut invalid — salvarea a fost oprită" });
      try {
        const vechi = await readFile(cale, "utf8").catch(() => null);
        if (vechi) await writeFile(cale + ".bak", vechi, "utf8");
        await writeFile(cale, html, "utf8");
        console.log(`💾 ${nume} salvat (${(html.length / 1048576).toFixed(1)} MB); copia anterioară: ${nume}.bak`);
        json(res, 200, { ok: true, octeti: html.length, fisier: nume, backup: nume + ".bak" });
      } catch (e) {
        console.error("   ✖ salvare eșuată: " + e.message);
        json(res, 500, { error: `nu pot scrie ${nume}: ` + e.message });
      }
    });
    return;
  }

  // Interogare stare extragere
  if (url.pathname.startsWith("/api/extract/") && req.method === "GET") {
    const job = joburi.get(url.pathname.slice("/api/extract/".length));
    if (!job) return json(res, 404, { error: "job inexistent sau expirat" });
    const r = { stare: job.stare, pagina: job.pagina, total: job.total, mod: job.mod };
    if (job.stare === "gata") { r.rezultat = job.rezultat; joburi.delete(url.pathname.slice("/api/extract/".length)); }
    if (job.stare === "eroare") { r.eroare = job.eroare; joburi.delete(url.pathname.slice("/api/extract/".length)); }
    return json(res, 200, r);
  }

  if (url.pathname === "/api/claude" && req.method === "POST") {
    if (inFlight >= MAX_CONCURRENT) {
      const acum = Date.now();
      const cel_mai_vechi = Math.max(0, ...[...active.values()].map(a => Math.round((acum - a.t0) / 1000)));
      return json(res, 429, {
        error: `Puntea are deja ${inFlight} apeluri în curs (cel mai vechi de ${cel_mai_vechi} s). Se reia automat când se eliberează un slot.`,
        ocupat: true, inFlight, max: MAX_CONCURRENT, cel_mai_vechi,
      });
    }
    let body = "", preaMare = false;
    req.on("data", c => {
      body += c;
      if (body.length > 96e6 && !preaMare) { preaMare = true; json(res, 413, { error: "Cererea depășește 96 MB. Documentele trebuie procesate prin punte (text + OCR), nu trimise ca PDF brut." }); req.destroy(); }
    });
    req.on("end", async () => {
      if (preaMare) return;
      let payload;
      try { payload = JSON.parse(body); } catch { return json(res, 400, { error: "JSON invalid" }); }
      if (!payload.prompt) return json(res, 400, { error: "Lipsește `prompt`" });
      inFlight++;
      const t0 = Date.now();
      console.log(`→ cerere (${payload.prompt.length} caractere)…`);
      try {
        const r = await runClaude(payload);
        console.log(`← răspuns în ${Math.round((Date.now() - t0) / 1000)}s (${r.text.length} caractere)`);
        json(res, 200, { text: r.text, model: r.model });
      } catch (e) {
        console.error("✖ " + e.message);
        json(res, 502, { error: e.message });
      } finally { inFlight--; }
    });
    return;
  }

  if (req.method === "GET" && (url.pathname === "/" || PAGINI[url.pathname.slice(1)])) {
    const nume = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    try {
      const html = await readFile(PAGINI[nume], "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(html);
    } catch {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end(`Nu găsesc ${nume} lângă folderul bridge/.`);
    }
  }

  res.writeHead(404); res.end("not found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("┌──────────────────────────────────────────────────────────┐");
  console.log("│  Punte Claude pentru Prompturi Propunere Tehnică          │");
  console.log("└──────────────────────────────────────────────────────────┘");
  console.log("  Deschide:  http://localhost:" + PORT);
  console.log("  Model:     " + MODEL_DEFAULT + "   (schimbă cu PTP_MODEL=sonnet)");
  console.log("  Fișiere:   până la " + Math.round(MAX_UPLOAD / 1048576) + " MB, cu OCR automat pentru paginile scanate");
  console.log("  Oprire:    Ctrl+C\n");
});
