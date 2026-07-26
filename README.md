# Prompturi Propunere Tehnică — Proiectare / Proiectare + Execuție

Pagină web cu descrierile (task-prompts) pentru capitolele unei propuneri tehnice din construcții
— structură SICAP/SEAP, contracte de proiectare și de proiectare + execuție.

- Conținutul este **criptat AES-256-GCM** direct în `index.html`; accesul se face cu utilizator și parolă.
  După prima autentificare rămâi conectat pe dispozitiv până apeși „Ieșire”.
- **208 descrieri de nivel expert**, fiecare structurată pe ROL / SURSE ȘI EXTRAGERE / CONȚINUT /
  VERIFICĂRI / CAPCANE / FORMĂ, ancorate în documentația licitației (caiet de sarcini, fișă de date,
  formulare, clarificări, contract) și în documentațiile tehnice ale proiectului.
- **🎯 Indicații & regenerare** la fiecare capitol: dai indicații în limbaj natural, bifezi recomandările
  skill-ului și regenerezi descrierea; poți reveni la versiunea anterioară.
- **Salvare definitivă** — descrierile îmbunătățite devin textul oficial: dispar marcajele „modificat”,
  rezistă la reîncărcare și, cu puntea pornită, se scriu direct în `index.html` (recriptat cu aceeași
  parolă, cu copie de siguranță `index.html.bak`). Se face automat la finalul rulării în masă sau manual,
  din butonul „💾 Salvează definitiv”.
- **⚡ Îmbunătățește tot** — rulează îmbunătățirea pe toate capitolele deodată, fără să intri în fiecare.
  Apelurile sunt eșalonate (paralelism 1–3, pauză configurabilă între ele), cu progres live, pauză, oprire,
  reluarea doar a celor eșuate și reîncercare automată la erori temporare. Fiecare capitol păstrează
  versiunea anterioară, deci revenirea rămâne posibilă.
- **Nimic nu se pierde la oprire** — starea rulării se salvează după fiecare capitol. Poți opri sau închide
  pagina; la revenire butonul devine „↻ Continuă (N)” și rularea reia exact de unde a rămas, fără să
  refacă ce era gata. La fel și analiza unei licitații: loturile deja procesate se păstrează și se reiau.
- **🗂 Arhivă** de proiecte-licitații (documente licitație + propunere tehnică), pe care rulează skill-ul
  de analiză; rezultatele se combină într-un corpus de recomandări care se îmbunătățește cu fiecare
  licitație adăugată. Datele rămân local, în browser (IndexedDB).
- **Fișiere mari, cu OCR și indexare** — cu puntea pornită se încarcă documente de sute de MB (PDF, DOCX,
  imagini). Textul se extrage local cu PDFKit; paginile scanate trec automat prin OCR nativ (Vision,
  română + engleză). Documentele se indexează pe fragmente cu număr de pagină, iar la rularea skill-ului
  se trimit doar fragmentele relevante, în locul trunchierii oarbe.
- **„Descarcă HTML actualizat”** regenerează `index.html` cu descrierile curente (opțional cu parolă nouă).

## Funcțiile AI — prin abonamentul Claude Code, fără cheie API

Deschide un Terminal în folderul proiectului și rulează:

```bash
node bridge/ptp-bridge.mjs
```

Apoi deschide **http://localhost:8791**. Pagina detectează automat puntea și folosește abonamentul tău
Claude Code pentru „Îmbunătățește”, „Regenerează descrierea” și rularea skill-ului.

Puntea ascultă doar pe `127.0.0.1` și rulează `claude -p` fără unelte (doar generare de text).
Dacă apare eroare de autentificare, rulează o dată `claude` în Terminal și autentifică-te cu abonamentul tău.

Opțional: `PTP_MODEL=sonnet node bridge/ptp-bridge.mjs` (model), `PTP_PORT=9000` (port).

Alternativ, se poate configura o cheie API Anthropic din ⚙ Conexiune — singura variantă care poate
trimite documente PDF către model (prin punte, documentele se încarcă în format DOCX/TXT).

Publicat prin GitHub Pages.
