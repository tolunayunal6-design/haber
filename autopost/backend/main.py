import os, io, uuid, re, requests, urllib.parse as urlparse
from typing import Optional, Dict, Any, List, Tuple
from fastapi import FastAPI, HTTPException, Request, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
import feedparser

# === Pillow & S3 ===
from PIL import Image, ImageDraw, ImageFont, ImageOps
import boto3

# === App / Env ===
APP_ORIGIN = os.getenv("ALLOW_ORIGIN", "http://localhost:3000")
META_APP_ID = os.getenv("META_APP_ID", "")
META_APP_SECRET = os.getenv("META_APP_SECRET", "")
FB_REDIRECT = os.getenv("FB_REDIRECT", "http://localhost:8000/auth/facebook/callback")

S3_BUCKET = os.getenv("S3_BUCKET", "")
S3_REGION = os.getenv("S3_REGION", "")
S3_PUBLIC_DOMAIN = (os.getenv("S3_PUBLIC_DOMAIN") or "").rstrip("/")

app = FastAPI(title=os.getenv("APP_NAME","Autoposter"))
app.add_middleware(
    CORSMiddleware,
    allow_origins=[APP_ORIGIN],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ===== In-memory state =====
JOB: Dict[str, Any] = {
    "active": False,
    "feed_url": "",
    "ig_page_id": "",
    "template": {
        "text": "Son dakika başlık",
        "fontSize": 48,
        "lineHeight": 1.1,
        "color": "#ffffff",
        "align": "center",
        "box": {"x": 40, "y": 40, "w": 600, "h": 200},
        "background_url": "",
        "overlay_url": "",
        "format": "square",
        "overlay_box": {"x": 0, "y": 0, "w": 1080, "h": 1080},
        "overlay_opacity": 1.0,
        "overlay_keep_ratio": True,
        # logo varsayılanları
        "logo_url": "",
        "logo_box": {"x": 840, "y": 840, "w": 200, "h": 200},
        "logo_opacity": 1.0,
        "logo_keep_ratio": True,
    }
}
TOKENS: Dict[str, Any] = { "user_access_token": "", "pages": [] }  # pages: [{page_id,name,ig_user_id}]

# ===== Models =====
class TemplateBox(BaseModel):
    x: int; y: int; w: int; h: int

class TemplateConfig(BaseModel):
    text: str
    fontSize: int
    lineHeight: float
    color: str
    align: str  # "left" | "center" | "right"
    box: TemplateBox

    background_url: Optional[str] = ""
    format: Optional[str] = "square"  # "square" | "portrait" | "landscape"

    overlay_url: Optional[str] = ""
    overlay_box: Optional[TemplateBox] = None
    overlay_opacity: Optional[float] = 1.0
    overlay_keep_ratio: Optional[bool] = True

    # YENİ: logo alanları
    logo_url: Optional[str] = ""
    logo_box: Optional[TemplateBox] = None
    logo_opacity: Optional[float] = 1.0
    logo_keep_ratio: Optional[bool] = True

class JobUpsert(BaseModel):
    feed_url: str
    ig_page_id: str
    template: TemplateConfig

class RenderReq(BaseModel):
    title: str
    image_url: Optional[str] = None
    template: Optional[TemplateConfig] = None

# ===== Helpers =====
def _user_token() -> str:
    t = TOKENS.get("user_access_token", "").strip()
    if not t:
        raise HTTPException(500, "Facebook hesabı bağlı değil (token boş).")
    return t

def _list_pages() -> List[Dict[str, Any]]:
    if TOKENS.get("pages"):
        return TOKENS["pages"]
    raw = os.getenv("IG_PAGES","")
    out = []
    for part in raw.split(","):
        part = part.strip()
        if not part or ":" not in part: continue
        ig_user_id, name = part.split(":",1)
        out.append({"page_id": None, "name": name.strip(), "ig_user_id": ig_user_id.strip()})
    return out

# --- font helper ---
def _load_font(px: int) -> ImageFont.FreeTypeFont:
    for path in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
    ]:
        try:
            return ImageFont.truetype(path, px)
        except Exception:
            pass
    return ImageFont.load_default()

# --- size helper ---
def _size_for(fmt: Optional[str]) -> Tuple[int,int]:
    if fmt == "portrait":
        return (1080, 1350)   # 4:5
    if fmt == "landscape":
        return (1350, 1080)   # 5:4
    return (1080, 1080)       # 1:1

# --- fetch helper (tarayıcı gibi indir) ---
def _fetch_image(url: str, size: tuple[int, int]) -> Image.Image:
    import urllib.parse as _up
    UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
          "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
    p = _up.urlparse(url)
    origin = f"{p.scheme}://{p.netloc}"
    headers = {
        "User-Agent": UA,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        "Referer": origin,
    }

    r = requests.get(url, headers=headers, timeout=20)
    if r.status_code == 403:
        r = requests.get(url, headers=headers, timeout=20)

    try:
        r.raise_for_status()
        img = Image.open(io.BytesIO(r.content))
        img = img.convert("RGBA") if img.mode != "RGBA" else img
        return img
    except Exception as ex:
        print("[bg] download/open error:", url, ex)
        raise

# --- draw wrapped text into box ---
def _draw_text_into_box(canvas: Image.Image, text: str, box: TemplateBox, color: str, align: str, font_size: int, line_height: float):
    draw = ImageDraw.Draw(canvas)
    font = _load_font(int(font_size))

    x, y, w, h = box.x, box.y, box.w, box.h
    words = (text or "").split()
    lines: List[str] = []
    cur = ""
    for word in words:
        test = (cur + " " + word).strip()
        if draw.textlength(test, font=font) <= (w - 24):
            cur = test
        else:
            if cur: lines.append(cur)
            cur = word
        if (len(lines)+1) * int(font_size * line_height) > h - 12:
            break
    if cur: lines.append(cur)

    for i, line in enumerate(lines):
        lw = draw.textlength(line, font=font)
        if align == "left":
            tx = x + 12
        elif align == "right":
            tx = x + w - 12 - lw
        else:
            tx = x + (w - lw)//2
        ty = y + 12 + int(i * font_size * line_height)
        draw.text((tx+2, ty+2), line, font=font, fill=(0,0,0,140))
        draw.text((tx, ty), line, font=font, fill=color)

# --- render template image ---
def render_template_image(template: Dict[str, Any], title: str) -> Image.Image:
    fmt = template.get("format") or "square"
    W, H = _size_for(fmt)
    canvas = Image.new("RGBA", (W, H), (17,17,17,255))

    # 1) Background
    bg_url = (template.get("background_url") or "").strip()
    if bg_url:
        try:
            bg = _fetch_image(bg_url, (W, H))
            bg_fit = ImageOps.fit(bg, (W, H), method=Image.LANCZOS)
            canvas.alpha_composite(bg_fit)
        except Exception as ex:
            print("[background] error:", ex)

    # 2) Overlay (background'ın ÜSTÜNE)
    ov_url = (template.get("overlay_url") or "").strip()
    if ov_url:
        try:
            ov_img = _fetch_image(ov_url, (W, H))
            ob = template.get("overlay_box") or {"x": 0, "y": 0, "w": W, "h": H}
            obox = TemplateBox(**{**{"x":0,"y":0,"w":W,"h":H}, **ob})
            keep = bool(template.get("overlay_keep_ratio", True))
            alpha = float(template.get("overlay_opacity", 1.0))

            if keep:
                fit = ImageOps.contain(ov_img, (obox.w, obox.h), method=Image.LANCZOS)
                if alpha < 1.0:
                    a = fit.split()[-1].point(lambda p: int(p * max(0.0, min(1.0, alpha))))
                    fit.putalpha(a)
                px = obox.x + (obox.w - fit.width)//2
                py = obox.y + (obox.h - fit.height)//2
                canvas.alpha_composite(fit, (px, py))
            else:
                fit = ov_img.resize((obox.w, obox.h), resample=Image.LANCZOS)
                if alpha < 1.0:
                    a = fit.split()[-1].point(lambda p: int(p * max(0.0, min(1.0, alpha))))
                    fit.putalpha(a)
                canvas.alpha_composite(fit, (obox.x, obox.y))
        except Exception as ex:
            print("[overlay] error:", ex)

    # 3) Text (overlay'in ÜSTÜNE)
    tbox_in = template.get("box") or {"x": 40, "y": 40, "w": int(W*0.6), "h": 220}
    tbox = TemplateBox(**{**{"x": 40, "y": 40, "w": int(W*0.6), "h": 220}, **tbox_in})
    text = (title or template.get("text") or "").strip()
    _draw_text_into_box(
        canvas,
        text,
        tbox,
        color=template.get("color") or "#ffffff",
        align=template.get("align") or "center",
        font_size=int(template.get("fontSize") or 48),
        line_height=float(template.get("lineHeight") or 1.1),
    )

    # 4) Logo (EN ÜSTE)
    logo_url = (template.get("logo_url") or "").strip()
    if logo_url:
        try:
            lg_img = _fetch_image(logo_url, (W, H))
            lb = template.get("logo_box") or {"x": W-240, "y": H-240, "w": 200, "h": 200}
            lbox = TemplateBox(**{**{"x": W-240, "y": H-240, "w": 200, "h": 200}, **lb})
            keep = bool(template.get("logo_keep_ratio", True))
            alpha = float(template.get("logo_opacity", 1.0))

            if keep:
                fit = ImageOps.contain(lg_img, (lbox.w, lbox.h), method=Image.LANCZOS)
                if alpha < 1.0:
                    a = fit.split()[-1].point(lambda p: int(p * max(0.0, min(1.0, alpha))))
                    fit.putalpha(a)
                px = lbox.x + (lbox.w - fit.width)//2
                py = lbox.y + (lbox.h - fit.height)//2
                canvas.alpha_composite(fit, (px, py))
            else:
                fit = lg_img.resize((lbox.w, lbox.h), resample=Image.LANCZOS)
                if alpha < 1.0:
                    a = fit.split()[-1].point(lambda p: int(p * max(0.0, min(1.0, alpha))))
                    fit.putalpha(a)
                canvas.alpha_composite(fit, (lbox.x, lbox.y))
        except Exception as ex:
            print("[logo] error:", ex)

    return canvas.convert("RGB")

# --- S3 upload (rendered image) ---
def upload_public(img: Image.Image) -> str:
    if not (S3_BUCKET and os.getenv("AWS_ACCESS_KEY_ID") and os.getenv("AWS_SECRET_ACCESS_KEY")):
        raise HTTPException(400, "Public upload ayarlı değil (S3 env eksik).")
    key = f"uploads/rendered/{uuid.uuid4().hex}.jpg"
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=95, optimize=True)
    buf.seek(0)
    s3 = boto3.client("s3", region_name=S3_REGION or None)
    s3.put_object(
        Bucket=S3_BUCKET, Key=key, Body=buf.getvalue(),
        ContentType="image/jpeg", CacheControl="public, max-age=31536000"
    )
    if S3_PUBLIC_DOMAIN:
        dom = S3_PUBLIC_DOMAIN
        if dom.startswith("http://"):
            dom = "https://" + dom[len("http://"):]
        return f"{dom}/{key}"
    if S3_REGION:
        return f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/{key}"
    return f"https://{S3_BUCKET}.s3.amazonaws.com/{key}"

# --- S3 upload (ham dosya: overlay/logo) ---
def upload_bytes_public_raw(data: bytes, content_type: str, ext: str, prefix: str = "uploads") -> str:
    if not (S3_BUCKET and os.getenv("AWS_ACCESS_KEY_ID") and os.getenv("AWS_SECRET_ACCESS_KEY")):
        raise HTTPException(400, "Public upload ayarlı değil (S3 env eksik).")
    key = f"{prefix}/{uuid.uuid4().hex}{ext}"
    s3 = boto3.client("s3", region_name=S3_REGION or None)
    s3.put_object(
        Bucket=S3_BUCKET, Key=key, Body=data,
        ContentType=content_type, CacheControl="public, max-age=31536000"
    )
    if S3_PUBLIC_DOMAIN:
        dom = S3_PUBLIC_DOMAIN
        if dom.startswith("http://"):
            dom = "https://" + dom[len("http://"):]
        return f"{dom}/{key}"
    if S3_REGION:
        return f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/{key}"
    return f"https://{S3_BUCKET}.s3.amazonaws.com/{key}"

# ===== Public endpoints =====
@app.get("/health")
def health():
    return {"ok": True}

@app.get("/api/ig/pages")
def ig_pages():
    return {"data": _list_pages(), "connected": bool(TOKENS.get("user_access_token"))}

@app.get("/api/job")
def get_job():
    return {"data": JOB}

@app.post("/api/job")
def upsert_job(payload: JobUpsert):
    JOB["feed_url"] = payload.feed_url.strip()
    JOB["ig_page_id"] = payload.ig_page_id.strip()
    JOB["template"] = payload.template.model_dump()
    return {"status":"ok","data": JOB}

@app.post("/api/job/start")
def start_job():
    if not JOB["feed_url"] or not JOB["ig_page_id"]:
        raise HTTPException(400, "feed_url ve ig_page_id boş olamaz.")
    JOB["active"] = True
    return {"status":"started"}

@app.post("/api/job/stop")
def stop_job():
    JOB["active"] = False
    return {"status":"stopped"}

@app.get("/api/job/active")
def get_active_job():
    if not JOB.get("active"):
        return {"active": False}
    return {"active": True, "feed_url": JOB["feed_url"], "template": JOB["template"], "ig_page_id": JOB["ig_page_id"]}

# ===== OAuth: Facebook ile bağlan =====
@app.get("/api/auth/facebook/login")
def fb_login():
    if not META_APP_ID or not FB_REDIRECT:
        raise HTTPException(500, "META_APP_ID/FB_REDIRECT eksik.")
    params = {
        "client_id": META_APP_ID,
        "redirect_uri": FB_REDIRECT,
        "scope": "pages_show_list,instagram_basic,instagram_content_publish",
        "response_type": "code",
    }
    url = "https://www.facebook.com/v19.0/dialog/oauth?" + urlparse.urlencode(params)
    return {"auth_url": url}

@app.get("/auth/facebook/callback")
def fb_callback(request: Request):
    code = request.query_params.get("code")
    if not code:
        return RedirectResponse(url=f"{APP_ORIGIN}/pages?error=missing_code")
    token_res = requests.get(
        "https://graph.facebook.com/v19.0/oauth/access_token",
        params={
            "client_id": META_APP_ID,
            "redirect_uri": FB_REDIRECT,
            "client_secret": META_APP_SECRET,
            "code": code,
        },
        timeout=30
    )
    if token_res.status_code >= 400:
        return RedirectResponse(url=f"{APP_ORIGIN}/pages?error=token")
    user_access_token = token_res.json().get("access_token", "")
    TOKENS["user_access_token"] = user_access_token

    pages_res = requests.get(
        "https://graph.facebook.com/v19.0/me/accounts",
        params={"fields":"id,name,access_token","access_token": user_access_token},
        timeout=30
    )
    pages = []
    if pages_res.status_code < 400:
        for p in pages_res.json().get("data", []):
            page_id = p.get("id")
            name = p.get("name")
            ig_res = requests.get(
                f"https://graph.facebook.com/v19.0/{page_id}",
                params={"fields":"instagram_business_account","access_token": user_access_token},
                timeout=30
            )
            ig_user_id = None
            if ig_res.status_code < 400:
                ig_user_id = (ig_res.json().get("instagram_business_account") or {}).get("id")
            pages.append({"page_id": page_id, "name": name, "ig_user_id": ig_user_id})
    TOKENS["pages"] = pages

    return RedirectResponse(url=f"{APP_ORIGIN}/pages?ok=1")

# ===== ÇIKIŞ / bağlantıyı kes =====
@app.post("/api/auth/facebook/logout")
def fb_logout():
    token = TOKENS.get("user_access_token", "")
    if token and META_APP_ID and META_APP_SECRET:
        try:
            app_token = f"{META_APP_ID}|{META_APP_SECRET}"
            dbg = requests.get(
                "https://graph.facebook.com/v19.0/debug_token",
                params={"input_token": token, "access_token": app_token},
                timeout=15
            )
            if dbg.status_code < 400:
                user_id = (dbg.json().get("data") or {}).get("user_id")
                if user_id:
                    requests.delete(
                        f"https://graph.facebook.com/v19.0/{user_id}/permissions",
                        params={"access_token": token},
                        timeout=15
                    )
        except Exception as e:
            print("[logout] revoke warning:", e)

    TOKENS["user_access_token"] = ""
    TOKENS["pages"] = []
    JOB["ig_page_id"] = ""
    return {"status": "disconnected"}

# ===== IG publish (kısaltılmış) =====
class IGPublish(BaseModel):
    image_url: str
    caption: str = ""
    ig_user_id: Optional[str] = None
    dry_run: bool = False

def _ig_publish(ig_user_id: str, image_url: str, caption: str = "", dry_run: bool = False):
    if not ig_user_id: raise HTTPException(400, "ig_user_id gerekli.")
    if not image_url: raise HTTPException(400, "image_url gerekli.")
    token = _user_token()
    base = "https://graph.facebook.com/v19.0"
    r1 = requests.post(f"{base}/{ig_user_id}/media",
                       data={"image_url": image_url, "caption": caption, "access_token": token}, timeout=60)
    if r1.status_code >= 400: raise HTTPException(r1.status_code, f"media create hata: {r1.text}")
    creation_id = r1.json().get("id")
    if dry_run: return {"creation_id": creation_id, "dry_run": True}
    r2 = requests.post(f"{base}/{ig_user_id}/media_publish",
                       data={"creation_id": creation_id, "access_token": token}, timeout=60)
    if r2.status_code >= 400: raise HTTPException(r2.status_code, f"media publish hata: {r2.text}")
    media_id = r2.json().get("id")
    return {"media_id": media_id}

@app.post("/api/ig/publish")
def ig_publish(body: IGPublish):
    ig_user_id = body.ig_user_id or JOB.get("ig_page_id") or ""
    out = _ig_publish(ig_user_id=ig_user_id, image_url=body.image_url, caption=body.caption, dry_run=body.dry_run)
    return {"status":"ok","result": out}

# ===== Upload endpoint (overlay/logo dosyası) =====
@app.post("/api/upload")
async def upload_file(kind: str = "overlay", file: UploadFile = File(...)):
    ct = (file.content_type or "").lower()
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "Dosya 10MB sınırını aşıyor.")

    if kind == "overlay":
        if ct != "image/png":
            raise HTTPException(400, "Overlay PNG olmalı (şeffaflık için).")
        url = upload_bytes_public_raw(data, "image/png", ".png", prefix="uploads/overlay")
        return {"status": "ok", "url": url}
    elif kind == "logo":
        if ct in ("image/png",):
            url = upload_bytes_public_raw(data, "image/png", ".png", prefix="uploads/logo")
        elif ct in ("image/jpeg","image/jpg"):
            url = upload_bytes_public_raw(data, "image/jpeg", ".jpg", prefix="uploads/logo")
        else:
            raise HTTPException(400, "Logo PNG veya JPG olmalı.")
        return {"status": "ok", "url": url}
    else:
        raise HTTPException(400, "Bilinmeyen kind")

# ===== Render endpoint (upload + url döner) =====
@app.post("/api/render")
def render(req: RenderReq):
    tmpl = (req.template.model_dump() if isinstance(req.template, TemplateConfig) else (req.template or JOB["template"]))
    img = render_template_image(tmpl, req.title)
    url = upload_public(img)
    return {"status":"ok","image_url": url, "used_template": True, "size": list(img.size)}

# ===== RSS helpers =====
IMG_RX = re.compile(r'<img[^>]+src="([^"]+)"', re.I)
def _first_image_from_entry(entry):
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

# ===== RSS → IG now =====
class RSSPostNow(BaseModel):
    feed_url: str | None = None
    caption_field: str | None = "title"
    dry_run: bool = False
    use_template: bool = False

@app.post("/api/rss/post_now")
def rss_post_now(body: RSSPostNow):
    feed_url = (body.feed_url or JOB.get("feed_url") or "").strip()
    ig_user_id = (JOB.get("ig_page_id") or "").strip()
    if not feed_url: raise HTTPException(400, "feed_url boş")
    if not ig_user_id: raise HTTPException(400, "ig_page_id boş (Sayfalar'dan seçip kaydet)")

    d = feedparser.parse(feed_url)
    if not d.entries: raise HTTPException(400, "RSS boş görünüyor")
    e = d.entries[0]

    cap_field = (body.caption_field or "title")
    caption = (e.get(cap_field) or "").strip()

    used_template = False
    if body.use_template:
        rss_img = _first_image_from_entry(e)
        tmpl = dict(JOB.get("template") or {})
        if not (tmpl.get("background_url") or "").strip() and rss_img:
            tmpl["background_url"] = rss_img

        img = render_template_image(tmpl, caption or (e.get("title") or ""))
        image_url = upload_public(img)   # S3/CloudFront URL (HTTPS)
        used_template = True
    else:
        img_url = _first_image_from_entry(e)
        if not img_url: raise HTTPException(400, "İlk öğede görsel bulunamadı")
        image_url = img_url

    out = _ig_publish(ig_user_id=ig_user_id, image_url=image_url, caption=caption, dry_run=body.dry_run)
    return {
        "status":"ok",
        "image_url": image_url,
        "caption": caption,
        "result": out,
        "dry_run": body.dry_run,
        "used_template": used_template
    }
