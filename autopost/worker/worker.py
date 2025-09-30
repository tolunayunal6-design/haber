# worker/main.py
import os, time, re, requests, feedparser

BACKEND_BASE = os.getenv("BACKEND_BASE", "http://backend:8000")
INTERVAL = int(os.getenv("WORKER_INTERVAL_SECONDS", "60"))
CAPTION_FIELD = os.getenv("CAPTION_FIELD", "title")       # "title" | "summary"
DRY_RUN = os.getenv("DRY_RUN", "false").lower() == "true"
USE_TEMPLATE = os.getenv("USE_TEMPLATE", "true").lower() == "true"

def get_job_active():
    try:
        r = requests.get(f"{BACKEND_BASE}/api/job/active", timeout=15)
        if r.ok:
            return r.json()
    except Exception as e:
        print("[worker] /api/job/active err:", e)
    return {"active": False}

# Basit <img src="..."> yakalayıcı (sadece dedup için feed’i okurken işimize yarıyor)
IMG_RX = re.compile(r'<img[^>]+src="([^"]+)"', re.I)
def first_image(entry):
    mc = entry.get("media_content") or entry.get("media_thumbnail") or []
    if isinstance(mc, list) and mc and (mc[0].get("url") or mc[0].get("href")):
        return mc[0].get("url") or mc[0].get("href")
    encs = entry.get("enclosures") or entry.get("links") or []
    for en in encs:
        url = en.get("href") or en.get("url")
        if url and url.lower().split("?")[0].endswith((".jpg",".jpeg",".png",".webp")):
            return url
    htmls = []
    if entry.get("content"): htmls += [c.get("value") for c in entry["content"] if isinstance(c, dict)]
    if entry.get("summary"): htmls += [entry["summary"]]
    for h in htmls:
        if not h: continue
        m = IMG_RX.search(h)
        if m: return m.group(1)
    return None

# Basit bellek içi dedup
SEEN = set()
MAX_SEEN = 500  # çok büyümesin

def run_once():
    job = get_job_active()
    if not job.get("active"):
        print("[worker] no active job; sleep")
        return

    feed_url = job.get("feed_url")
    ig_user_id = job.get("ig_page_id")
    if not feed_url or not ig_user_id:
        print("[worker] missing feed or ig_user_id; sleep")
        return

    d = feedparser.parse(feed_url)
    if not d.entries:
        print("[worker] no entries")
        return

    # En güncel öğeyi al
    e = d.entries[0]
    guid = e.get("id") or e.get("link") or e.get("title") or ""
    if not guid:
        print("[worker] entry has no guid; skipping")
        return

    # Aynı haberi iki kez atma
    if guid in SEEN:
        print("[worker] already posted", guid[:120])
        return

    # Şablonlu gönderim için backend’e devret
    payload = {
        "feed_url": "",               # dashboard'a kaydettiysen boş bırak
        "caption_field": CAPTION_FIELD,
        "dry_run": DRY_RUN,
        "use_template": USE_TEMPLATE  # <<< ŞABLON ZORUNLU
    }

    try:
        r = requests.post(f"{BACKEND_BASE}/api/rss/post_now", json=payload, timeout=180)
        print("[worker] post_now:", r.status_code, r.text[:400])

        if r.ok:
            SEEN.add(guid)
            # set çok büyürse en eskileri boşalt
            if len(SEEN) > MAX_SEEN:
                for _ in range(len(SEEN) - MAX_SEEN):
                    SEEN.pop()
        else:
            # 9007 gibi “Media not ready” hatalarında tekrar deneyecek; SEEN’e eklemiyoruz
            pass
    except Exception as ex:
        print("[worker] post_now error:", ex)

if __name__ == "__main__":
    print(f"[worker] starting; backend={BACKEND_BASE} interval={INTERVAL}s template={USE_TEMPLATE} dry_run={DRY_RUN}")
    while True:
        run_once()
        time.sleep(INTERVAL)
