#!/usr/bin/env python3
"""
Extractor de text pentru PDF-uri, imagini și documente, cu OCR nativ macOS (Vision)
pentru paginile scanate. Fără dependențe de instalat: folosește PDFKit și Vision din macOS,
prin PyObjC (inclus în Python-ul de sistem). Rezervă: pdftotext/pdftoppm/tesseract, dacă există.

Utilizare:  python3 extract.py <fisier> [--dpi 200] [--prag 40] [--max-pagini N]
stdout: JSON  {metoda, limbi, pagini, paginiOcr, continut:[{p, ocr, text}]}
stderr: progres  "TOTAL n" / "PROGRES i/n text|ocr"
"""
import json, os, re, subprocess, sys, tempfile

def prog(s):
    sys.stderr.write(s + "\n"); sys.stderr.flush()

_ctrl = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
def curata(t):
    """Elimină caracterele de control și spațiile inutile din textul extras."""
    t = _ctrl.sub(" ", t or "")
    t = t.replace("­", "")                 # cratimă opțională
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r" *\n *", "\n", t)
    return re.sub(r"\n{3,}", "\n\n", t).strip()

args = sys.argv[1:]
if not args:
    prog("EROARE lipsește fișierul"); sys.exit(2)
cale = args[0]
def opt(name, default):
    return type(default)(args[args.index(name) + 1]) if name in args and args.index(name) + 1 < len(args) else default
DPI = opt("--dpi", 200)
PRAG = opt("--prag", 40)
MAXP = opt("--max-pagini", 3000)

ext = os.path.splitext(cale)[1].lower().lstrip(".")
IMG = {"png", "jpg", "jpeg", "tif", "tiff", "heic", "bmp", "gif", "webp"}

# ─────────────── OCR nativ (Vision) ───────────────
VIZIUNE = None
LIMBI = []
try:
    import Vision
    from Foundation import NSURL
    import Quartz
    _r = Vision.VNRecognizeTextRequest.alloc().init()
    _l, _e = _r.supportedRecognitionLanguagesAndReturnError_(None)
    _l = list(_l or [])
    LIMBI = [x for x in ("ro-RO", "en-US") if x in _l] or (["en-US"] if "en-US" in _l else _l[:1])
    VIZIUNE = True
except Exception:
    VIZIUNE = False

def ocr_cgimage(img):
    req = Vision.VNRecognizeTextRequest.alloc().init()
    req.setRecognitionLevel_(0)          # 0 = accurate
    req.setUsesLanguageCorrection_(True)
    if LIMBI:
        req.setRecognitionLanguages_(LIMBI)
    h = Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(img, None)
    ok, err = h.performRequests_error_([req], None)
    if not ok:
        return ""
    obs = req.results() or []
    randuri = []
    for o in obs:
        c = o.topCandidates_(1)
        if c and len(c):
            bb = o.boundingBox()
            randuri.append((bb.origin.y + bb.size.height / 2, bb.origin.x, c[0].string()))
    randuri.sort(key=lambda t: (-round(t[0], 2), t[1]))
    return "\n".join(t[2] for t in randuri)

def randeaza(page, dpi):
    import Quartz
    rect = page.boundsForBox_(Quartz.kPDFDisplayBoxMediaBox)
    sc = dpi / 72.0
    w, h = int(rect.size.width * sc), int(rect.size.height * sc)
    if w <= 0 or h <= 0 or w > 20000 or h > 20000:
        return None
    cs = Quartz.CGColorSpaceCreateDeviceRGB()
    ctx = Quartz.CGBitmapContextCreate(None, w, h, 8, 0, cs, Quartz.kCGImageAlphaNoneSkipLast)
    if ctx is None:
        return None
    Quartz.CGContextSetRGBFillColor(ctx, 1, 1, 1, 1)
    Quartz.CGContextFillRect(ctx, Quartz.CGRectMake(0, 0, w, h))
    Quartz.CGContextScaleCTM(ctx, sc, sc)
    Quartz.CGContextTranslateCTM(ctx, -rect.origin.x, -rect.origin.y)
    page.drawWithBox_toContext_(Quartz.kPDFDisplayBoxMediaBox, ctx)
    return Quartz.CGBitmapContextCreateImage(ctx)

# ─────────────── Rezervă: poppler + tesseract ───────────────
def are(cmd):
    return subprocess.run(["which", cmd], capture_output=True).returncode == 0

def rezerva_pdf(cale):
    if not are("pdftotext"):
        return None
    txt = subprocess.run(["pdftotext", "-layout", cale, "-"], capture_output=True).stdout.decode("utf-8", "replace")
    pagini = txt.split("\f")
    out = []
    for i, t in enumerate(pagini):
        t = t.strip()
        facut_ocr = False
        if len(t) < PRAG and are("pdftoppm") and are("tesseract"):
            with tempfile.TemporaryDirectory() as d:
                subprocess.run(["pdftoppm", "-r", str(DPI), "-f", str(i + 1), "-l", str(i + 1), "-png", cale, d + "/p"],
                               capture_output=True)
                for f in sorted(os.listdir(d)):
                    lang = "ron" if "ron" in subprocess.run(["tesseract", "--list-langs"], capture_output=True).stdout.decode() else "eng"
                    r = subprocess.run(["tesseract", os.path.join(d, f), "stdout", "-l", lang], capture_output=True)
                    o = r.stdout.decode("utf-8", "replace").strip()
                    if o:
                        t = o; facut_ocr = True
        if t:
            out.append({"p": i + 1, "ocr": facut_ocr, "text": t})
        prog("PROGRES %d/%d %s" % (i + 1, len(pagini), "ocr" if facut_ocr else "text"))
    return out

# ─────────────── Execuție ───────────────
continut = []
metoda = "text"

if ext in IMG:
    if not VIZIUNE:
        prog("EROARE OCR indisponibil pentru imagini pe acest sistem"); sys.exit(3)
    import Quartz
    from Foundation import NSURL
    src = Quartz.CGImageSourceCreateWithURL(NSURL.fileURLWithPath_(cale), None)
    img = Quartz.CGImageSourceCreateImageAtIndex(src, 0, None) if src else None
    if img is None:
        prog("EROARE nu pot citi imaginea"); sys.exit(3)
    prog("TOTAL 1"); prog("PROGRES 1/1 ocr")
    continut = [{"p": 1, "ocr": True, "text": ocr_cgimage(img)}]
    metoda = "ocr"

elif ext == "pdf":
    facut = False
    if VIZIUNE:
        try:
            from Quartz import PDFDocument
            from Foundation import NSURL
            doc = PDFDocument.alloc().initWithURL_(NSURL.fileURLWithPath_(cale))
            if doc is None:
                raise RuntimeError("PDF ilizibil")
            if doc.isLocked():
                prog("EROARE PDF protejat cu parolă"); sys.exit(4)
            total = min(doc.pageCount(), MAXP)
            prog("TOTAL %d" % total)
            nr_ocr = 0
            for i in range(total):
                p = doc.pageAtIndex_(i)
                t = (p.string() or "").strip()
                if len(t) >= PRAG:
                    continut.append({"p": i + 1, "ocr": False, "text": t})
                    prog("PROGRES %d/%d text" % (i + 1, total))
                else:
                    prog("PROGRES %d/%d ocr" % (i + 1, total))
                    img = randeaza(p, DPI)
                    o = ocr_cgimage(img) if img is not None else ""
                    if o:
                        nr_ocr += 1
                    if o or t:
                        continut.append({"p": i + 1, "ocr": bool(o), "text": o or t})
            metoda = "text" if nr_ocr == 0 else ("ocr" if nr_ocr >= total else "mixt")
            facut = True
        except SystemExit:
            raise
        except Exception as e:
            prog("AVERTISMENT PDFKit a eșuat (%s), încerc varianta de rezervă" % e)
    if not facut:
        r = rezerva_pdf(cale)
        if r is None:
            prog("EROARE nu pot extrage textul: lipsesc atât PyObjC/Vision, cât și pdftotext"); sys.exit(5)
        continut = r
        metoda = "mixt" if any(x["ocr"] for x in continut) else "text"

else:
    # docx / txt / rtf / doc — prin textutil (macOS), rezervă pentru cazul în care browserul nu a putut
    if ext in ("txt", "md", "csv"):
        continut = [{"p": 1, "ocr": False, "text": open(cale, encoding="utf-8", errors="replace").read()}]
    else:
        r = subprocess.run(["textutil", "-convert", "txt", "-stdout", cale], capture_output=True)
        if r.returncode != 0:
            prog("EROARE format nesuportat: ." + ext); sys.exit(6)
        continut = [{"p": 1, "ocr": False, "text": r.stdout.decode("utf-8", "replace")}]
    prog("TOTAL 1"); prog("PROGRES 1/1 text")

continut = [{"p": x["p"], "ocr": x["ocr"], "text": curata(x["text"])} for x in continut]
continut = [x for x in continut if x["text"]]

json.dump({
    "metoda": metoda,
    "limbi": LIMBI,
    "pagini": len(continut),
    "paginiOcr": sum(1 for x in continut if x["ocr"]),
    "continut": continut,
}, sys.stdout, ensure_ascii=False)
