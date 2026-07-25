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
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX = join(HERE, "..", "index.html");
const PORT = Number(process.env.PTP_PORT || 8791);
const CLAUDE = process.env.PTP_CLAUDE_BIN || "claude";
const MODEL_DEFAULT = process.env.PTP_MODEL || "opus";
const TIMEOUT_MS = Number(process.env.PTP_TIMEOUT_MS || 600000);
const MAX_CONCURRENT = 2;

let inFlight = 0;

function cors(res, req) {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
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

    let out = "", err = "", done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true; child.kill("SIGKILL");
      reject(new Error("Claude nu a răspuns în " + Math.round(TIMEOUT_MS / 1000) + " s."));
    }, TIMEOUT_MS);

    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { err += d; });
    child.on("error", e => {
      if (done) return; done = true; clearTimeout(timer);
      reject(new Error(e.code === "ENOENT"
        ? "Nu găsesc comanda `claude`. Instalează Claude Code sau setează PTP_CLAUDE_BIN cu calea completă."
        : e.message));
    });
    child.on("close", () => {
      if (done) return; done = true; clearTimeout(timer);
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

const server = createServer(async (req, res) => {
  cors(res, req);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/health") {
    return json(res, 200, { ok: true, service: "ptp-bridge", model: MODEL_DEFAULT, inFlight, max: MAX_CONCURRENT });
  }

  if (url.pathname === "/api/claude" && req.method === "POST") {
    if (inFlight >= MAX_CONCURRENT) return json(res, 429, { error: "Prea multe cereri simultane. Așteaptă să se termine cea curentă." });
    let body = "";
    req.on("data", c => { body += c; if (body.length > 8e6) req.destroy(); });
    req.on("end", async () => {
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

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    try {
      const html = await readFile(INDEX, "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(html);
    } catch {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Nu găsesc index.html lângă folderul bridge/.");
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
  console.log("  Oprire:    Ctrl+C\n");
});
