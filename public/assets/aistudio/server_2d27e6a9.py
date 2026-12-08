import re, shutil, tempfile, threading, time, uuid
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

app = FastAPI()
ROOT = Path(__file__).parent
TMP = Path(tempfile.gettempdir()) / "velora"
TMP.mkdir(exist_ok=True)
PAGES = re.compile(r"(^|\.)(facebook\.com|fb\.watch|instagram\.com|pinterest\.(com|co\.uk|ca|fr|de|jp)|pin\.it)$")
CDNS = re.compile(r"(^|\.)(fbcdn\.net|cdninstagram\.com|pinimg\.com)$")
MEDIA, JOBS = {}, {}  # in memory: run one server process
UA = {"User-Agent": "Mozilla/5.0"}


def check(url, pattern=PAGES):
    p = urlparse(url)
    if p.scheme != "https" or not pattern.search(p.hostname or "") or p.port:
        raise HTTPException(400, "Use an https link from Facebook, Instagram or Pinterest.")
    return url


def fetch(url, pattern=PAGES, method="GET"):
    """Follow redirects by hand so every hop stays on an allowed host."""
    for _ in range(5):
        r = httpx.request(method, check(url, pattern), headers=UA, timeout=30)
        if not r.is_redirect:
            return r
        url = urljoin(url, r.headers["location"])
    raise HTTPException(502, "Too many redirects.")


class Meta(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = {}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("property"):
            self.tags.setdefault(a["property"], a.get("content"))


def image_from_page(url):
    r = fetch(url)
    m = Meta()
    m.feed(r.text)
    src = m.tags.get("og:image")
    if not src or m.tags.get("og:video") or "/login" in str(r.url):
        return None
    note = "Preview-sized image published by the page. It may not be the original."
    if urlparse(src).hostname == "i.pinimg.com":
        base = re.sub(r"\.com/[^/]+/", ".com/originals/", src).rsplit(".", 1)[0]
        for ext in ("jpg", "png", "gif", "webp"):
            if fetch(f"{base}.{ext}", CDNS, "HEAD").status_code == 200:
                src, note = f"{base}.{ext}", "Original file from Pinterest."
                break
    head = fetch(src, CDNS, "HEAD")
    return {"kind": "image", "src": src, "thumb": src, "note": note,
            "title": m.tags.get("og:title") or "image",
            "size": int(head.headers.get("content-length", 0)) or None}


def ydl_opts(**extra):
    return {"quiet": True, "noplaylist": True,
            "allowed_extractors": ["facebook.*", "instagram.*", "pinterest.*"], **extra}


class Link(BaseModel):
    url: str


@app.post("/api/analyse")
def analyse(link: Link):
    url = check(link.url.strip())
    if urlparse(url).hostname == "pin.it":
        url = str(fetch(url).url)
    items, error = [], ""
    try:
        with yt_dlp.YoutubeDL(ydl_opts()) as y:
            info = y.extract_info(url, download=False)
        entries = info.get("entries")
        for n, e in enumerate(entries or [info], 1):
            fm = (e or {}).get("formats") or []
            video = [f for f in fm if f.get("vcodec") != "none"]
            if not video:
                continue
            items.append({
                "kind": "video", "page": url, "index": n if entries else None,
                "title": e.get("title") or "video", "thumb": e.get("thumbnail"),
                "duration": e.get("duration"),
                "heights": sorted({f["height"] for f in video if f.get("height")}, reverse=True),
                "audio": any(f.get("vcodec") == "none" and f.get("acodec") != "none" for f in fm),
            })
    except yt_dlp.utils.DownloadError as ex:
        error = str(ex)
    if not items:
        image = image_from_page(url)
        items = [image] if image else []
    if not items:
        low = error.lower()
        why = ("This post needs a login, so VELORA can’t access it." if "login" in low or "private" in low
               else "The platform is rate limiting this server. Try again later." if "429" in low or "rate" in low
               else "No downloadable media found. The post may be private, deleted or unsupported.")
        raise HTTPException(422, why)
    out = []
    for item in items:
        key = uuid.uuid4().hex
        MEDIA[key] = item
        out.append({"id": key, **{k: v for k, v in item.items() if k not in ("src", "page")}})
    return out


def run_job(job, item, choice, folder):
    try:
        if item["kind"] == "image":
            r = fetch(item["src"], CDNS)
            r.raise_for_status()
            ext = r.headers.get("content-type", "image/jpeg").split("/")[-1].replace("jpeg", "jpg")
            (folder / f"velora-{job['id'][:8]}.{ext}").write_bytes(r.content)
        else:
            def hook(d):
                total = d.get("total_bytes") or d.get("total_bytes_estimate")
                job.update(done=d.get("downloaded_bytes"), total=total,
                           speed=d.get("speed"), eta=d.get("eta"))
            if choice == "audio":
                fmt = "ba"
            elif choice.isdigit():
                fmt = f"bv*[height={choice}]+ba/b[height={choice}]"
            else:
                fmt = "bv*+ba/b"
            extra = {"playlist_items": str(item["index"]), "noplaylist": False} if item["index"] else {}
            with yt_dlp.YoutubeDL(ydl_opts(
                    format=fmt, progress_hooks=[hook], merge_output_format="mp4/mkv",
                    outtmpl=str(folder / "%(title).60B [%(id)s].%(ext)s"), **extra)) as y:
                y.download([item["page"]])
        job["file"] = str(next(p for p in folder.iterdir() if p.suffix != ".part"))
        job["status"] = "ready"
    except Exception:
        job["status"] = "failed"


class Want(BaseModel):
    id: str
    choice: str = "original"


@app.post("/api/jobs")
def start(want: Want):
    item = MEDIA.get(want.id)
    if not item:
        raise HTTPException(404, "This result expired. Analyse the link again.")
    for old in TMP.iterdir():  # remove files older than an hour
        if time.time() - old.stat().st_mtime > 3600:
            shutil.rmtree(old, ignore_errors=True)
    jid = uuid.uuid4().hex
    (TMP / jid).mkdir()
    JOBS[jid] = {"id": jid, "status": "working"}
    threading.Thread(target=run_job, args=(JOBS[jid], item, want.choice, TMP / jid), daemon=True).start()
    return {"id": jid}


@app.get("/api/jobs/{jid}")
def status(jid: str):
    if jid not in JOBS:
        raise HTTPException(404, "Unknown download.")
    return {k: v for k, v in JOBS[jid].items() if k != "file"}


@app.get("/api/files/{jid}")
def file(jid: str):
    path = Path(JOBS.get(jid, {}).get("file", ""))
    if not path.is_file():
        raise HTTPException(404, "File expired. Download it again.")
    return FileResponse(path, filename=path.name)


@app.get("/")
def home():
    return FileResponse(ROOT / "index.html")
