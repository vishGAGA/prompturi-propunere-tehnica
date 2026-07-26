# Prompturi Propunere Tehnică — Proiectare / Proiectare + Execuție

Pagină web cu descrierile (task-prompts) pentru capitolele unei propuneri tehnice din construcții
— structură SICAP/SEAP, contracte de proiectare și de proiectare + execuție.

- Conținutul este **criptat AES-256-GCM** direct în `index.html`; accesul se face cu utilizator și parolă.
  După prima autentificare rămâi conectat pe dispozitiv până apeși „Ieșire”.
- **208 descrieri de nivel expert**, fiecare structurată pe ROL / SURSE ȘI EXTRAGERE / CONȚINUT /
  VERIFICĂRI / CAPCANE / FORMĂ, ancorate în documentația licitației și adaptate pe tipul de contract
  (numai proiectare vs. proiectare + execuție).
- **💡 Îmbunătățește** pe un capitol sau **⚡ Îmbunătățește toate capitolele** — cu Claude. Rezultatul se
  **salvează automat ca text oficial**: dispar marcajele „modificat”, rezistă la reîncărcare și, cu puntea
  pornită, se scrie direct în `index.html` (recriptat cu aceeași parolă, cu copie `index.html.bak`).
- Rularea în masă merge la rând sau în paralel pe bucăți (1–3 apeluri, pauză configurabilă), cu progres
  live, pauză, oprire și reîncercare automată la erori temporare.
- **Nimic nu se pierde la oprire** — starea se salvează după fiecare capitol; la revenire butonul devine
  „↻ Continuă (N)” și rularea reia exact de unde a rămas.
- Fiecare capitol are „↩ Anulează îmbunătățirea”, ca revenire la textul dinaintea ultimei generări.
- Din meniul „⋯”: Extinde tot, Export/Import JSON, Descarcă HTML actualizat, Ieșire.

## Funcțiile AI — prin abonamentul Claude Code, fără cheie API

Deschide un Terminal în folderul proiectului și rulează:

```bash
node bridge/ptp-bridge.mjs
```

Apoi deschide **http://localhost:8791**. Pagina detectează automat puntea și folosește abonamentul tău
Claude Code. Tot de acolo se face și salvarea directă în `index.html`.

Puntea ascultă doar pe `127.0.0.1` și rulează `claude -p` fără unelte (doar generare de text).
Dacă apare eroare de autentificare, rulează o dată `claude` în Terminal și autentifică-te cu abonamentul tău.

Opțional: `PTP_MODEL=sonnet node bridge/ptp-bridge.mjs` (model), `PTP_PORT=9000` (port).

Alternativ, se poate configura o cheie API Anthropic din ⚙ Conexiune.

Publicat prin GitHub Pages.
