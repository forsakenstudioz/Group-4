"""Gurunath IAS Study Hub - plays your downloaded videos instead of YouTube.
Standard library only. Edit config.json to point at your videos folder."""
import base64, datetime, difflib, hmac, json, mimetypes, os, queue, re, secrets, shutil, socket, struct, subprocess, sys, threading, time, unicodedata, urllib.error, urllib.request, webbrowser, zlib
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(BASE, "config.json"), encoding="utf-8-sig"))
ROOT = os.path.abspath(CFG["videos_dir"])
PORT = int(CFG.get("port", 5500))
EXT = {".mp4", ".mkv", ".webm", ".mov", ".m4v"}
PAGE = os.path.join(BASE, "index.html")
LAN = "--lan" in sys.argv                      # phone mode: reachable from other devices on your Wi-Fi (PIN protected)
PIN = str(CFG.get("phone_pin") or "") or f"{secrets.randbelow(10 ** 6):06d}"
SESS, FAILS = set(), {}
PIN_PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Zoro Academy</title>
<body style="font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0f141a;color:#e6eaef">
<form method=post action=/_pin style="display:grid;gap:14px;width:min(330px,90vw);text-align:center"><h2 style="margin:0">Zoro Academy</h2>
<p style="margin:0;color:#9aa7b5">Enter the phone PIN shown in the app on your laptop</p>{err}
<input name=pin inputmode=numeric autocomplete=off autofocus style="font-size:28px;text-align:center;padding:12px;border-radius:12px;border:1px solid #334;background:#171e26;color:inherit;letter-spacing:6px">
<button style="font-size:18px;padding:12px;border-radius:12px;border:0;background:#6d4aff;color:#fff">Open</button></form>"""


def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        ips += [a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass
    out = []
    for ip in ips:
        if ip and not ip.startswith(("127.", "169.254.")) and ip not in out:
            out.append(ip)
    return sorted(out, key=lambda ip: (not ip.startswith(("192.168.", "10.")), ip))


def clean_ext(newv, cur):
    """A phone may rename or tick items, but it may not point the app at new files on the laptop."""
    try:
        new = json.loads(newv)
        old = {x.get("id"): x for x in json.loads(cur or "[]") if isinstance(x, dict)}
    except ValueError:
        return cur or "[]"
    keep = [x for x in new if isinstance(x, dict) and (x.get("src") != "local" or old.get(x.get("id"), {}).get("path") == x.get("path"))]
    return json.dumps(keep, ensure_ascii=False)
STORE = os.path.join(BASE, "progress.json")   # your progress + notes, shared by every browser/window
ONLINE = "--online" in sys.argv                # play from YouTube links only
APPMODE = "--app" in sys.argv                  # open in a tab-less app window
lock = threading.Lock()


def load_store():
    try:
        return json.load(open(STORE, encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def find_browser():
    if CFG.get("browser") and os.path.isfile(CFG["browser"]):
        return CFG["browser"]
    bases = [os.environ.get(k) for k in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData")]
    for rel in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe",
                r"BraveSoftware\Brave-Browser\Application\brave.exe"):
        for b in bases:
            if b and os.path.isfile(os.path.join(b, rel)):
                return os.path.join(b, rel)
    return shutil.which("msedge") or shutil.which("chrome") or shutil.which("brave")


def open_window(url):
    exe = find_browser() if APPMODE else None
    if exe:
        subprocess.Popen([exe, f"--app={url}", "--start-maximized"])
    else:
        if APPMODE:
            print("(Edge/Chrome not found, opening your normal browser instead)")
        webbrowser.open(url)


def natural(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def key(s):
    """Compare titles by letters/digits only (Tamil marks kept), so spacing,
    punctuation and case differences in file names do not matter."""
    s = unicodedata.normalize("NFC", s).lower()
    return "".join(c for c in s if unicodedata.category(c)[0] in "LNM")


def site_videos():
    s = open(PAGE, encoding="utf-8").read()
    data, _ = json.JSONDecoder().raw_decode(s[s.index("const DATA=") + 11:])
    return [(k, j, f["n"], t, yid) for k, f in enumerate(data["v"], 1)
            for j, (t, yid) in enumerate(f["v"], 1)]


def local_files():
    out = []
    for d, _, files in os.walk(ROOT):
        rel_d = os.path.relpath(d, ROOT).replace("\\", "/")
        parents = [] if rel_d == "." else rel_d.split("/")
        for f in files:
            stem, ext = os.path.splitext(f)
            if ext.lower() not in EXT:
                continue
            m = re.match(r"\s*(\d{1,4})\s*[.\-_)]\s*(.*)$", stem, re.S)
            out.append({"rel": "/".join(parents + [f]), "parents": parents,
                        "num": int(m.group(1)) if m else None,
                        "key": key(m.group(2) if m else stem),
                        "ids": set(re.findall(r"[\[(]([\w-]{11})[\])]", stem))})
    return out


def build_map():
    sv, lf = site_videos(), local_files()
    by_id = {i: n for n, L in enumerate(lf) for i in L["ids"]}
    by_key = {}
    for n, L in enumerate(lf):
        by_key.setdefault(L["key"], []).append(n)
    pairs = []
    for si, (k, j, fname, title, yid) in enumerate(sv):
        if yid in by_id:
            pairs.append((100, si, by_id[yid]))
            continue
        fk = key(fname)
        for n in by_key.get(key(title), []):
            L, score = lf[n], 1
            for seg in L["parents"]:  # folder hint: "36", "36. POLITY" or "INDIAN POLITY"
                m = re.match(r"\s*(\d+)", seg)
                if (m and int(m.group(1)) == k) or (fk and fk in key(seg)):
                    score += 3
            if L["num"] == j:
                score += 2
            pairs.append((score, si, n))
    pairs.sort(key=lambda p: (-p[0], p[1]))
    mapping, used = {}, set()
    for score, si, n in pairs:
        yid = sv[si][4]
        if yid in mapping or (n in used and score < 100):
            continue
        mapping[yid] = lf[n]["rel"]
        used.add(n)
    free = {n: L["key"] for n, L in enumerate(lf) if n not in used}
    for k, j, fname, title, yid in sv:  # near-matches (truncated or sanitized names)
        if yid in mapping or not free:
            continue
        hit = difflib.get_close_matches(key(title), list(set(free.values())), n=1, cutoff=0.9)
        if hit:
            n = next(n for n, kk in free.items() if kk == hit[0])
            mapping[yid] = lf[n]["rel"]
            used.add(n)
            del free[n]
    missing = [(fname, title) for k, j, fname, title, yid in sv if yid not in mapping]
    unused = [lf[n]["rel"] for n in range(len(lf)) if n not in used]
    return {y: "/media/" + quote(r) for y, r in mapping.items()}, missing, unused, len(sv), len(lf)


def mp4_seconds(path):
    """Read the length from the mp4/m4v/mov header (no extra software needed)."""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        pos = 0
        while pos + 8 <= size:
            f.seek(pos)
            sz, typ = struct.unpack(">I4s", f.read(8))
            hdr = 8
            if sz == 1:
                sz, hdr = struct.unpack(">Q", f.read(8))[0], 16
            elif sz == 0:
                sz = size - pos
            if sz < hdr:
                return None
            if typ == b"moov":
                data = f.read(min(sz - hdr, 64 << 20))
                i = data.find(b"mvhd")
                if i < 0:
                    return None
                j = i + 4
                if data[j] == 1:
                    ts, du = struct.unpack(">IQ", data[j + 20:j + 32])
                else:
                    ts, du = struct.unpack(">II", data[j + 12:j + 20])
                return du / ts if ts and du else None
            pos += sz
    return None


def _vint(b, i, keep=False):
    first, n, mask = b[i], 1, 0x80
    while n <= 8 and not first & mask:
        mask >>= 1
        n += 1
    val = first if keep else first & (mask - 1)
    for k in range(1, n):
        val = (val << 8) | b[i + k]
    return val, n


def _mkv_info(b):
    i = b.find(b"\x15\x49\xa9\x66")
    while i >= 0:  # the first hit can be a pointer in the SeekHead, so try each
        try:
            size, n = _vint(b, i + 4)
            p, scale, dur = i + 4 + n, 1000000, None
            end = min(p + size, len(b))
            while p < end:
                eid, en = _vint(b, p, True)
                sz, sn = _vint(b, p + en)
                d = b[p + en + sn:p + en + sn + sz]
                if eid == 0x2AD7B1:
                    scale = int.from_bytes(d, "big")
                elif eid == 0x4489:
                    dur = struct.unpack(">f" if sz == 4 else ">d", d)[0]
                p += en + sn + sz
            if dur:
                return dur * scale / 1e9
        except (IndexError, struct.error):
            pass
        i = b.find(b"\x15\x49\xa9\x66", i + 1)
    return None


def mkv_seconds(path):
    """Read the length of .mkv / .webm files (only the start of the file is read)."""
    with open(path, "rb") as f:
        for n in (1 << 17, 1 << 20):
            f.seek(0)
            b = f.read(n)
            r = _mkv_info(b)
            if r or len(b) < n:
                return r
    return None


def seconds(path):
    try:
        if path.lower().endswith((".mkv", ".webm")):
            return mkv_seconds(path)
        return mp4_seconds(path)
    except Exception:
        return None


THUMBS = os.path.join(BASE, "thumbs")
RETRY_SECS = 20   # how often the app re-checks for internet when something is still missing
NETFAIL = [0.0]   # time of the last failed internet request (so we do not keep waiting when offline)
DUR_FILE = os.path.join(BASE, "durations.json")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
FETCH = {"busy": False, "done": 0, "total": 0}


def load_durs():
    try:
        return {k: int(v) for k, v in json.load(open(DUR_FILE, encoding="utf-8")).items()}
    except (OSError, ValueError):
        return {}


DURS = load_durs()


def save_durs():
    json.dump(DURS, open(DUR_FILE + ".tmp", "w", encoding="utf-8"))
    os.replace(DUR_FILE + ".tmp", DUR_FILE)


def write_durations(url_map):
    """Lengths of the videos you downloaded, read from the files themselves."""
    cache_file = os.path.join(BASE, "durations_cache.json")
    try:
        cache = json.load(open(cache_file, encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}
    dur, fresh = {}, {}
    FETCH.update(done=0, total=len(url_map))
    for n, (yid, url) in enumerate(url_map.items(), 1):
        FETCH["done"] = n
        if n % 200 == 0:
            print(f"  lengths read from your files: {n}/{len(url_map)}")
        p = os.path.join(ROOT, unquote(url[7:]))
        try:
            st = os.stat(p)
        except OSError:
            continue
        k = f"{unquote(url[7:])}|{st.st_size}|{int(st.st_mtime)}"
        d = cache.get(k) or seconds(p)
        if d:
            fresh[k] = d
            dur[yid] = round(d)
    json.dump(fresh, open(cache_file, "w", encoding="utf-8"))
    DURS.update(dur)
    save_durs()
    return dur


def yt_length(vid):
    """Length in seconds of a YouTube video, without playing it."""
    try:  # 1) small player request
        body = json.dumps({"context": {"client": {"clientName": "WEB", "clientVersion": "2.20250101.00.00", "hl": "en"}},
                           "videoId": vid}).encode()
        req = urllib.request.Request("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", body,
                                     {"Content-Type": "application/json", "User-Agent": UA, "Origin": "https://www.youtube.com"})
        n = json.load(urllib.request.urlopen(req, timeout=8)).get("videoDetails", {}).get("lengthSeconds")
        if n:
            return int(n)
    except Exception:
        pass
    try:  # 2) the watch page, read only until the length appears
        req = urllib.request.Request(f"https://www.youtube.com/watch?v={vid}", headers={
            "User-Agent": UA, "Accept-Language": "en", "Accept-Encoding": "gzip", "Cookie": "CONSENT=YES+1; SOCS=CAI"})
        r = urllib.request.urlopen(req, timeout=10)
        dec = zlib.decompressobj(16 + zlib.MAX_WBITS) if r.headers.get("Content-Encoding") == "gzip" else None
        buf = ""
        while True:
            chunk = r.read(65536)
            if not chunk:
                break
            buf += (dec.decompress(chunk) if dec else chunk).decode("utf-8", "ignore")
            m = re.search(r'"lengthSeconds":"(\d+)"', buf)
            if m:
                return int(m.group(1))
            buf = buf[-200:]
    except Exception:
        pass
    return None


def fetch_missing():
    """Background job: find the length of every lesson we don't know yet."""
    ids = list(dict.fromkeys(v[4] for v in site_videos()))
    todo = [y for y in ids if y not in DURS]
    if not todo:
        return
    q, fails = queue.Queue(), [0]
    for y in todo:
        q.put(y)
    FETCH.update(busy=True, done=0, total=len(todo))
    print(f"Reading lengths of {len(todo)} videos from YouTube in the background (one time only)...")

    def work():
        while FETCH["busy"]:
            try:
                y = q.get_nowait()
            except queue.Empty:
                return
            n = yt_length(y)
            with lock:
                if n:
                    DURS[y], fails[0] = n, 0
                else:
                    fails[0] += 1
                FETCH["done"] += 1
                if FETCH["done"] % 50 == 0:
                    save_durs()
                    print(f"  lengths read: {FETCH['done']}/{len(todo)}")
                if fails[0] >= 12:
                    FETCH["busy"] = False
            time.sleep(0.1)

    ts = [threading.Thread(target=work, daemon=True) for _ in range(4)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    stopped = fails[0] >= 12
    FETCH["busy"] = False
    save_durs()
    print("Could not reach YouTube for video lengths (offline or blocked). Will retry next time." if stopped
          else f"Video lengths ready ({len(DURS)} known).")


def thumb_fetch(vid):
    """Saved thumbnail for a lesson; downloads it from YouTube once if we are online."""
    f = os.path.join(THUMBS, vid + ".jpg")
    if os.path.isfile(f):
        return f
    if time.time() - NETFAIL[0] < 30:
        return None
    try:
        req = urllib.request.Request(f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg", headers={"User-Agent": UA})
        data = urllib.request.urlopen(req, timeout=5).read()
        if len(data) < 1500:
            return None
        os.makedirs(THUMBS, exist_ok=True)
        open(f, "wb").write(data)
        return f
    except urllib.error.HTTPError:
        return None
    except Exception:
        NETFAIL[0] = time.time()
        return None


def fetch_thumbs():
    """Background job: keep a copy of every thumbnail so they also show offline."""
    ids = [y for y in dict.fromkeys(v[4] for v in site_videos()) if not os.path.isfile(os.path.join(THUMBS, y + ".jpg"))]
    if not ids:
        return
    print(f"Saving {len(ids)} thumbnails for offline use (one time only)...")
    q, state = queue.Queue(), {"done": 0, "fails": 0}
    for y in ids:
        q.put(y)

    def work():
        while state["fails"] < 12:
            try:
                y = q.get_nowait()
            except queue.Empty:
                return
            NETFAIL[0] = 0.0
            if thumb_fetch(y):
                state["fails"] = 0
            elif NETFAIL[0]:
                state["fails"] += 1
            state["done"] += 1
            if state["done"] % 200 == 0:
                print(f"  thumbnails saved: {state['done']}/{len(ids)}")
            time.sleep(0.05)

    ts = [threading.Thread(target=work, daemon=True) for _ in range(4)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    print("Thumbnails: offline or blocked, will retry next time." if state["fails"] >= 12 else "Thumbnails saved.")


def online():
    for host in ("www.youtube.com", "i.ytimg.com"):
        try:
            socket.create_connection((host, 443), timeout=3).close()
            return True
        except OSError:
            pass
    return False


ONLINE_CACHE = [0.0, False]


def thumbs_saved():
    return len(os.listdir(THUMBS)) if os.path.isdir(THUMBS) else 0


def background_loop(url_map):
    """Runs after the app is open. Reads lengths from your files, then keeps checking:
    whenever the internet is available and something is still missing, it fills it in."""
    FETCH["busy"] = True
    try:
        if url_map:
            print("Reading video lengths from your files (first run only, the app is already usable)...")
            d = write_durations(url_map)
            print(f"Lengths read from {len(d)} downloaded files.")
    except Exception as e:
        print("Video lengths from files: skipped because of an error:", e)
    FETCH["busy"] = False
    ids = list(dict.fromkeys(v[4] for v in site_videos()))
    wait, was_offline = RETRY_SECS, False
    while True:
        missing = sum(1 for y in ids if y not in DURS) + sum(1 for y in ids if not os.path.isfile(os.path.join(THUMBS, y + ".jpg")))
        if missing:
            if online():
                if was_offline:
                    print("Internet is back - filling in the missing lengths and thumbnails...")
                    was_offline = False
                before = len(DURS) + thumbs_saved()
                FETCH["busy"] = True
                try:  # thumbnails and lengths in parallel, so pictures appear quickly
                    jobs = [threading.Thread(target=fetch_missing, daemon=True), threading.Thread(target=fetch_thumbs, daemon=True)]
                    [j.start() for j in jobs]
                    [j.join() for j in jobs]
                except Exception as e:
                    print("Background fetch error:", e)
                FETCH["busy"] = False
                save_durs()
                # no progress (YouTube blocking us?) -> wait longer each time instead of hammering it
                wait = RETRY_SECS if len(DURS) + thumbs_saved() > before else min(wait * 2, 600)
            elif not was_offline:
                print("No internet right now. The app works normally; it will fetch missing lengths/thumbnails by itself when you are back online.")
                was_offline = True
        time.sleep(wait if missing else 300)


def ext_check(path):
    """Look at a file or folder the user wants to add under 'My resources'."""
    p = os.path.abspath(os.path.expanduser(path.strip().strip("\"'")))
    okx = EXT | {".pdf"}
    kind = lambda f: "pdf" if f.lower().endswith(".pdf") else "video"
    if os.path.isfile(p):
        if os.path.splitext(p)[1].lower() not in okx:
            return {"ok": False, "why": "type"}
        return {"ok": True, "isdir": False, "files": [{"path": p, "kind": kind(p)}]}
    if os.path.isdir(p):
        files = [{"path": os.path.join(d, f), "kind": kind(f),
                  "rel": "" if os.path.relpath(d, p) == "." else os.path.relpath(d, p).replace("\\", "/")}
                 for d, _, fs in os.walk(p) for f in fs if os.path.splitext(f)[1].lower() in okx]
        files.sort(key=lambda x: natural(x["path"]))
        return {"ok": True, "isdir": True, "name": os.path.basename(p) or p, "root": p, "files": files[:3000]}
    return {"ok": False, "why": "missing"}


UPLOAD_DIR = os.path.abspath(CFG.get("uploads_dir") or os.path.join(BASE, "uploads"))
MAX_UPLOAD = int(CFG.get("max_upload_mb", 8192)) << 20


def safe_name(n):
    n = os.path.basename(str(n).replace("\\", "/"))
    return re.sub(r'[\x00-\x1f<>:"/\\|?*]+', "_", n).strip(" .")[:150] or "file"


def save_upload(handler, name, group, length):
    """Stream an uploaded file (from a phone or the browser) into the uploads folder and add it to My resources."""
    name = safe_name(name)
    ext = os.path.splitext(name)[1].lower()
    if ext not in EXT | {".pdf"}:
        return 400, {"ok": False, "error": "Only video and PDF files can be added"}
    if length <= 0 or length > MAX_UPLOAD:
        return 413, {"ok": False, "error": f"File is empty or larger than {MAX_UPLOAD >> 20} MB"}
    parts = [safe_name(p) for p in re.split(r"\s*/\s*", group or "") if p.strip()] or ["Uploads"]
    folder = os.path.join(UPLOAD_DIR, *parts)
    if not os.path.abspath(folder).startswith(UPLOAD_DIR):
        return 400, {"ok": False, "error": "Bad folder name"}
    os.makedirs(folder, exist_ok=True)
    stem, path, k = os.path.splitext(name)[0], os.path.join(folder, name), 1
    while os.path.exists(path):
        k += 1
        path = os.path.join(folder, f"{stem} ({k}){ext}")
    tmp, left = path + ".part", length
    try:
        with open(tmp, "wb") as f:
            while left > 0:
                chunk = handler.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left > 0:
            raise OSError("upload was interrupted")
        os.replace(tmp, path)
    except OSError as e:
        if os.path.exists(tmp):
            os.remove(tmp)
        return 500, {"ok": False, "error": str(e)}
    item = {"id": "u" + secrets.token_hex(6), "title": os.path.splitext(os.path.basename(path))[0], "kind": "pdf" if ext == ".pdf" else "video",
            "src": "local", "path": path, "rel": "", "group": " / ".join(parts), "added": int(time.time() * 1000)}
    with lock:
        store = load_store()
        try:
            items = json.loads(store.get("g4_ext", "[]"))
        except ValueError:
            items = []
        items.append(item)
        store["g4_ext"] = json.dumps(items, ensure_ascii=False)
        json.dump(store, open(STORE + ".tmp", "w", encoding="utf-8"), ensure_ascii=False)
        os.replace(STORE + ".tmp", STORE)
    return 200, {"ok": True, "item": item}


def ext_item(xid):
    try:
        items = json.loads(load_store().get("g4_ext", "[]"))
    except ValueError:
        return None
    for x in items if isinstance(items, list) else []:
        if isinstance(x, dict) and x.get("id") == xid:
            return x
    return None


def ext_path(xid):
    """Only files you added in 'My resources' can be opened through /ext/<id>."""
    if xid.startswith("L") and xid in LIB["by_id"]:
        return LIB["by_id"][xid]
    x = ext_item(xid)
    return x.get("path") if x and x.get("src") == "local" else None



# ---------- Study library (a folder of PDFs on this computer, shown unit-wise) ----------
LIB_CFG = os.path.join(BASE, "library.json")
LIB = {"dir": "", "items": [], "by_id": {}, "scanning": False, "skipped": 0, "at": 0}
LIB_LOCK = threading.Lock()


def lib_dir():
    try:
        d = json.load(open(LIB_CFG, encoding="utf-8-sig")).get("dir")
        if d:
            return os.path.abspath(d)
    except (OSError, ValueError):
        pass
    if CFG.get("library_dir"):
        return os.path.abspath(CFG["library_dir"])
    d = os.path.join(BASE, "Resources")
    return d if os.path.isdir(d) else ""


def lib_scan():
    import hashlib
    with LIB_LOCK:
        if LIB["scanning"]:
            return
        LIB["scanning"] = True
    root, items, by_id, skipped = lib_dir(), [], {}, 0
    roots = [(root, "")] if root and os.path.isdir(root) else []
    for xd in (CFG.get("extra_dirs") or []):
        xd = os.path.abspath(xd)
        if os.path.isdir(xd) and xd != root:
            roots.append((xd, os.path.basename(xd.rstrip("\\/")) + "/"))
    try:
        for root_, pre in roots:
            for dp, dns, fns in os.walk(root_):
                dns.sort()
                for fn in sorted(fns):
                    full = os.path.join(dp, fn)
                    if not fn.lower().endswith(".pdf"):
                        skipped += 1
                        continue
                    rel = pre + os.path.relpath(full, root_).replace(os.sep, "/")
                    xid = "L" + hashlib.sha1(rel.encode("utf-8")).hexdigest()[:10]
                    try:
                        sz = os.path.getsize(full)
                    except OSError:
                        continue
                    items.append([xid, rel, sz])
                    by_id[xid] = full
    finally:
        LIB.update(dir=root, items=items, by_id=by_id, skipped=skipped, at=int(time.time()), scanning=False)


def lib_info():
    return {"dir": LIB["dir"], "exists": bool(LIB["dir"]) and os.path.isdir(LIB["dir"]), "scanning": LIB["scanning"],
            "skipped": LIB["skipped"], "at": LIB["at"], "items": LIB["items"]}


def lib_set_dir(d):
    d = os.path.abspath(os.path.expanduser((d or "").strip().strip('"')))
    if not os.path.isdir(d):
        return {"ok": False, "error": "That folder was not found: " + d}
    json.dump({"dir": d}, open(LIB_CFG, "w", encoding="utf-8"), ensure_ascii=False)
    lib_scan()
    return {"ok": True, **lib_info()}


def lib_pick():
    code = ("import tkinter as t\nfrom tkinter import filedialog as f\nr=t.Tk();r.withdraw();r.attributes('-topmost',True)\n"
            "print(f.askdirectory(title='Choose the folder with your study PDFs'))")
    try:
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=300).stdout.strip()
        return {"ok": True, "dir": out}
    except Exception:
        return {"ok": False, "error": "The folder picker is not available here. Type or paste the folder path instead."}


# ---------- Question bank (questions read from your test PDFs by the page; one small file per PDF) ----------
QB_DIR = os.path.join(BASE, "qbank")
QB_CACHE = {"sig": None, "data": None}


def qb_all():
    os.makedirs(QB_DIR, exist_ok=True)
    names = sorted(os.listdir(QB_DIR))
    sig = tuple((n, os.path.getmtime(os.path.join(QB_DIR, n))) for n in names)
    if QB_CACHE["sig"] != sig:
        out = {}
        for n in names:
            if n.endswith(".json"):
                try:
                    out[n[:-5]] = json.load(open(os.path.join(QB_DIR, n), encoding="utf-8"))
                except (OSError, ValueError):
                    pass
        QB_CACHE.update(sig=sig, data=out)
    return QB_CACHE["data"]


def qb_put(fid, val):
    if not re.fullmatch(r"L[0-9a-f]{10}", fid or "") or not isinstance(val, dict):
        return False
    os.makedirs(QB_DIR, exist_ok=True)
    tmp = os.path.join(QB_DIR, fid + ".tmp")
    json.dump(val, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, os.path.join(QB_DIR, fid + ".json"))
    return True


def qb_clear():
    for n in os.listdir(QB_DIR) if os.path.isdir(QB_DIR) else []:
        if n.endswith(".json"):
            os.remove(os.path.join(QB_DIR, n))

PDF_SAVED = os.path.join(BASE, "pdf_saved")
PDF_BACKUPS = os.path.join(BASE, "pdf_backups")


def pdf_save(xid, data):
    """Write an edited PDF back to its own path (a backup of the previous version is kept)."""
    path = ext_path(xid)
    if not path:
        return 400, "This PDF is not a file on this computer"
    if not data.startswith(b"%PDF-") or len(data) < 100:
        return 400, "That is not a valid PDF"
    try:
        if os.path.isfile(path):
            bdir = os.path.join(PDF_BACKUPS, re.sub(r"[^\w-]", "_", xid))
            os.makedirs(bdir, exist_ok=True)
            shutil.copy2(path, os.path.join(bdir, datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + ".pdf"))
            for old in sorted(os.listdir(bdir))[:-5]:
                os.remove(os.path.join(bdir, old))
        tmp = path + ".zoro-tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except PermissionError:
        return 500, "The file is read-only or open in another program. Close it there and try again."
    except OSError as e:
        return 500, "Could not write the file: " + str(e)
    return 200, ""


def fetch_pdf(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read(300 << 20)
    if not data.startswith(b"%PDF-"):
        raise ValueError("The link did not return a PDF file")
    return data


def pdf_copy(xid):
    """Download an online PDF next to the app so edits can be kept."""
    x = ext_item(xid)
    if not x or x.get("src") != "url":
        return {"ok": False, "error": "Not an online PDF"}
    try:
        data = fetch_pdf(x["url"])
    except Exception as e:
        return {"ok": False, "error": str(e)}
    os.makedirs(PDF_SAVED, exist_ok=True)
    name = re.sub(r'[\\/:*?"<>|]+', "_", x.get("title") or "document").strip(" .")[:80] or "document"
    path, n = os.path.join(PDF_SAVED, name + ".pdf"), 1
    while os.path.exists(path):
        n += 1
        path = os.path.join(PDF_SAVED, f"{name} ({n}).pdf")
    open(path, "wb").write(data)
    with lock:  # make the item a local file in the saved list right away
        store = load_store()
        try:
            items = json.loads(store.get("g4_ext", "[]"))
            for it in items:
                if isinstance(it, dict) and it.get("id") == xid:
                    it.update(src="local", path=path, rel="", orig=x.get("url"))
            store["g4_ext"] = json.dumps(items, ensure_ascii=False)
            json.dump(store, open(STORE + ".tmp", "w", encoding="utf-8"), ensure_ascii=False)
            os.replace(STORE + ".tmp", STORE)
        except ValueError:
            pass
    return {"ok": True, "path": path}


def ext_missing(ids):
    try:
        items = {x.get("id"): x for x in json.loads(load_store().get("g4_ext", "[]")) if isinstance(x, dict)}
    except ValueError:
        return []
    return [i for i in ids if items.get(i, {}).get("src") == "local" and not os.path.isfile(items[i].get("path") or "")]


def report():
    m, missing, unused, nsite, nloc = build_map()
    li = lambda xs: "".join(f"<li>{escape(x)}</li>" for x in xs) or "<li>none</li>"
    return f"""<!doctype html><meta charset=utf-8><title>Match report</title>
<body style="font:15px system-ui;max-width:900px;margin:30px auto;padding:0 16px">
<h2>Video match report</h2><p>Folder: <code>{escape(ROOT)}</code><br>
Lessons on the site: {nsite} · Video files found: {nloc} · Matched: <b>{len(m)}</b></p>
<h3>Lessons with no local file ({len(missing)}) - these will play from YouTube</h3>
<ul>{li(f'{a} / {b}' for a, b in missing)}</ul>
<h3>Video files not used ({len(unused)})</h3><ul>{li(unused)}</ul></body>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send_bytes(self, body, ctype):
        body = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1")

    def authed(self):
        m = re.search(r"(?:^|;\s*)zt=([\w-]+)", self.headers.get("Cookie", ""))
        return bool(m and m.group(1) in SESS)

    def gate(self, post=False):
        """In phone mode, other devices must enter the PIN first. Returns True if the request was handled."""
        if not LAN or self.is_local() or self.authed():
            return False
        ip, err = self.client_address[0], ""
        if post and urlparse(self.path).path == "/_pin":
            now = time.time()
            FAILS[ip] = [t for t in FAILS.get(ip, []) if now - t < 60]
            body = self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 200)).decode("ascii", "ignore")
            if len(FAILS[ip]) >= 5:
                err = '<p style="color:#f87171;margin:0">Too many tries. Wait a minute.</p>'
            elif hmac.compare_digest(parse_qs(body).get("pin", [""])[0].strip(), PIN):
                tok = secrets.token_urlsafe(18)
                SESS.add(tok)
                self.send_response(303)
                self.send_header("Set-Cookie", f"zt={tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000")
                self.send_header("Location", "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return True
            else:
                FAILS[ip].append(now)
                err = '<p style="color:#f87171;margin:0">Wrong PIN</p>'
        page = PIN_PAGE.replace("{err}", err).encode("utf-8")
        self.send_response(200 if urlparse(self.path).path == "/" or err else 401)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        self.wfile.write(page)
        return True

    def do_GET(self):
        if self.gate():
            return
        p = unquote(urlparse(self.path).path)
        if p in ("/api/ext/check", "/report") and not self.is_local():
            return self.send_error(403)
        if p == "/api/qbank":
            return self.send_bytes(json.dumps(qb_all(), ensure_ascii=False, separators=(",", ":")), "application/json")
        if p == "/api/lib":
            return self.send_bytes(json.dumps(lib_info(), ensure_ascii=False), "application/json")
        if p == "/api/upload/info":
            return self.send_bytes(json.dumps({"dir": UPLOAD_DIR, "max_mb": MAX_UPLOAD >> 20}), "application/json")
        if p == "/api/lan":
            if not self.is_local():
                return self.send_error(403)
            return self.send_bytes(json.dumps({"lan": LAN, "port": PORT, "ips": lan_ips() if LAN else [], "pin": PIN if LAN else ""}), "application/json")
        if p == "/":
            page = open(PAGE, encoding="utf-8").read()
            local = "{}" if ONLINE else json.dumps(build_map()[0], ensure_ascii=False)
            page = page.replace("/*LOCALMAP*/{}", local, 1)
            page = page.replace("/*STORE*/{}", json.dumps(load_store(), ensure_ascii=False), 1)
            return self.send_bytes(page, "text/html")
        if p == "/durations.js":
            return self.send_bytes("window.DUR=" + json.dumps(DURS) + ";", "text/javascript")
        m = re.fullmatch(r"/thumb/([\w-]{11})\.jpg", p)
        if m:
            f = thumb_fetch(m.group(1))
            return self.send_file(f) if f else self.send_error(404)
        if p == "/api/ext/check":
            q = parse_qs(urlparse(self.path).query).get("path", [""])[0]
            return self.send_bytes(json.dumps(ext_check(q), ensure_ascii=False), "application/json")
        m = re.fullmatch(r"/ext/([\w-]{3,40})", p)
        if m:
            f = ext_path(m.group(1))
            return self.send_file(f) if f and os.path.isfile(f) else self.send_error(404)
        m = re.fullmatch(r"/vendor/([\w.\-]+)", p)
        if m:
            f = os.path.join(BASE, "vendor", m.group(1))
            if not os.path.isfile(f):
                return self.send_error(404)
            ctype = "text/javascript" if f.endswith((".js", ".mjs")) else "text/css" if f.endswith(".css") else "text/plain"
            body = open(f, "rb").read()
            self.send_response(200)
            self.send_header("Content-Type", ctype + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=3600")
            self.end_headers()
            self.wfile.write(body)
            return
        if p == "/api/pdf/proxy":
            x = ext_item(parse_qs(urlparse(self.path).query).get("id", [""])[0])
            if not x or x.get("src") != "url":
                return self.send_error(404)
            try:
                data = fetch_pdf(x["url"])
            except Exception:
                return self.send_error(502)
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if p == "/api/online":
            if time.time() - ONLINE_CACHE[0] > 4:
                ONLINE_CACHE[:] = [time.time(), online()]
            return self.send_bytes(json.dumps({"online": ONLINE_CACHE[1]}), "application/json")
        if p == "/api/durations":
            return self.send_bytes(json.dumps({"dur": DURS, "thumbs": thumbs_saved(), **FETCH}), "application/json")
        if p == "/report":
            return self.send_bytes(report(), "text/html")
        if p.startswith("/media/"):
            full = os.path.abspath(os.path.join(ROOT, p[7:]))
            if full.startswith(ROOT + os.sep):
                return self.send_file(full)
            return self.send_error(403)
        self.send_error(404)

    def do_POST(self):
        if self.gate(post=True):
            return
        path = urlparse(self.path).path
        n = int(self.headers.get("Content-Length", 0))
        m = re.fullmatch(r"/api/pdf/save/([\w-]{3,40})", path)
        if m:
            code, err = pdf_save(m.group(1), self.rfile.read(min(n, 600 << 20)))
            return self.send_bytes(json.dumps({"ok": code == 200, "error": err}), "application/json") if code == 200 else self._json_err(code, err)
        if path in ("/api/qbank/put", "/api/qbank/clear"):
            if not self.is_local():
                return self.send_error(403)
            body = self.rfile.read(min(n, 64 << 20))
            if path == "/api/qbank/clear":
                qb_clear()
                return self.send_bytes("{}", "application/json")
            try:
                d = json.loads(body or b"{}")
            except ValueError:
                return self.send_error(400)
            return self.send_bytes(json.dumps({"ok": qb_put(d.get("fid"), d.get("v"))}), "application/json")
        if path in ("/api/lib/dir", "/api/lib/rescan", "/api/lib/pick"):
            if not self.is_local():
                return self.send_error(403)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self.send_error(400)
            if path == "/api/lib/dir":
                out = lib_set_dir(body.get("dir", ""))
            elif path == "/api/lib/pick":
                out = lib_pick()
            else:
                lib_scan()
                out = {"ok": True, **lib_info()}
            return self.send_bytes(json.dumps(out, ensure_ascii=False), "application/json")
        if path == "/api/upload":
            q = parse_qs(urlparse(self.path).query)
            code, out = save_upload(self, q.get("name", [""])[0], q.get("group", [""])[0], n)
            if code != 200:
                self.close_connection = True
            return self.send_bytes(json.dumps(out, ensure_ascii=False), "application/json") if code == 200 else self._json_err(code, out["error"])
        if path == "/api/pdf/copy":
            try:
                xid = json.loads(self.rfile.read(n) or b"{}").get("id", "")
            except ValueError:
                return self.send_error(400)
            return self.send_bytes(json.dumps(pdf_copy(xid), ensure_ascii=False), "application/json")
        if path == "/api/ext/exists":
            try:
                ids = json.loads(self.rfile.read(n) or b"{}").get("ids", [])
            except ValueError:
                return self.send_error(400)
            return self.send_bytes(json.dumps({"missing": ext_missing([i for i in ids if isinstance(i, str)][:5000])}), "application/json")
        m = re.fullmatch(r"/api/thumb/([\w-]{11})", path)
        if m:  # a frame the page captured from a downloaded video
            try:
                body = self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 600000)).decode("ascii", "ignore")
                data = base64.b64decode(body.split(",", 1)[1])
                os.makedirs(THUMBS, exist_ok=True)
                f = os.path.join(THUMBS, m.group(1) + ".jpg")
                if data[:3] == b"\xff\xd8\xff" and not os.path.isfile(f):
                    open(f, "wb").write(data)
            except Exception:
                return self.send_error(400)
            return self.send_bytes("{}", "application/json")
        if urlparse(self.path).path != "/api/store":
            return self.send_error(404)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            with lock:
                store = load_store()
                for k, v in data.items():
                    if v is None:
                        store.pop(k, None)
                    elif k.startswith("g4_") and isinstance(v, str):
                        store[k] = clean_ext(v, store.get(k)) if k == "g4_ext" and not self.is_local() else v
                json.dump(store, open(STORE + ".tmp", "w", encoding="utf-8"), ensure_ascii=False)
                os.replace(STORE + ".tmp", STORE)
        except (ValueError, AttributeError):
            return self.send_error(400)
        self.send_bytes("{}", "application/json")

    def _json_err(self, code, msg):
        body = json.dumps({"ok": False, "error": msg}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path):
        if not os.path.isfile(path):
            return self.send_error(404)
        size = os.path.getsize(path)
        start, end, code = 0, size - 1, 200
        m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if m and (m.group(1) or m.group(2)):
            code = 206
            if m.group(1):
                start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
            else:
                start = max(size - int(m.group(2)), 0)
        if start > end or start >= size:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        self.send_response(code)
        self.send_header("Content-Type", mimetypes.guess_type(path)[0] or "application/octet-stream")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (ConnectionError, OSError):
            pass


if __name__ == "__main__":
    url = f"http://127.0.0.1:{PORT}"
    m = {}
    if ONLINE:
        print("ONLINE mode: every lesson plays from its YouTube link (needs internet).")
    elif not os.path.isdir(ROOT):
        print(f"!! Folder not found: {ROOT}\n   Fix 'videos_dir' in config.json")
    else:
        m, missing, unused, nsite, nloc = build_map()
        print(f"{nloc} video files found, {len(m)} of {nsite} lessons matched.")
        print(f"Details: {url}/report")
    try:
        srv = ThreadingHTTPServer(("0.0.0.0" if LAN else "127.0.0.1", PORT), H)
    except OSError:
        sys.exit(f"!! Port {PORT} is busy. Stop VS Code Live Server (or any other copy of this app), or change 'port' in config.json.")
    if LAN:
        print("\nPHONE MODE is ON. Connect your phone to the SAME Wi-Fi as this laptop, then open:")
        for ip in lan_ips() or ["<this laptop's IP address>"]:
            print(f"    http://{ip}:{PORT}")
        print(f"  and enter this PIN on the phone:  {PIN}")
        print("  (If Windows asks about the firewall, tick 'Private networks' and press Allow.)\n")
    print(f"Open {url}  (leave this window open while studying; close it to stop)")
    threading.Timer(0.5, lambda: open_window(url)).start()
    threading.Thread(target=background_loop, args=(m,), daemon=True).start()
    threading.Thread(target=lib_scan, daemon=True).start()
    srv.serve_forever()
