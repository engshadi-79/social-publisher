"""منشور فيديو يرفعه المالك بنفسه: لا توليد ولا ذكاء اصطناعي، النظام يجدول وينشر ما صوّره فقط.

التدفّق: يرفع المالك الفيديو من اللوحة إلى مخزن Vercel Blob (رابط عام)، فيُحفظ الرابط في المنشور
(`image.video_url`، و`image.style: upload`). عند النشر يُنزَّل الفيديو ويُحوَّل إلى صيغة تقبلها كل المنصات
(H.264 + AAC بدقة لا تتجاوز 1080 على الجانب القصير و1920 على الطويل) بحجم أقل من حدّ gh-pages، ثم يمرّ
في مسار النشر المعتاد للريلات كما هو.
"""
import json
import subprocess
from pathlib import Path

import requests

from config import OUT_DIR

STYLE = "upload"
MAX_DOWNLOAD = 700 * 1024 * 1024          # ما يُقبل تنزيله من المخزن
MAX_OUTPUT = 90 * 1024 * 1024             # gh-pages يرفض الملف الأكبر من 100MB، فنترك هامشاً
TELEGRAM_OUTPUT = 44 * 1024 * 1024        # بوت تيليجرام لا يرفع أكثر من 50MB
AUDIO_KBPS = 160
MIN_VIDEO_KBPS = 700                      # دون هذا تسوء الجودة: الفيديو أطول من أن يُنشر بجودة مقبولة
MIN_SECONDS = 3


class UploadError(RuntimeError):
    pass


def is_uploaded(post: dict) -> bool:
    img = post.get("image") or {}
    return post.get("template") == "reel" and str(img.get("style") or "") == STYLE and bool(img.get("video_url"))


def _run(cmd: list[str], what: str, timeout: int = 900) -> subprocess.CompletedProcess:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if p.returncode:
        raise UploadError(f"{what}: {(p.stderr or p.stdout)[-300:]}")
    return p


def download(url: str, dst: Path) -> Path:
    dst.parent.mkdir(parents=True, exist_ok=True)
    got = 0
    with requests.get(url, stream=True, timeout=(20, 120), headers={"User-Agent": "social-publisher/1.0"}) as r:
        if r.status_code != 200:
            raise UploadError(f"تعذّر تنزيل الفيديو ({r.status_code}). ربما حُذف من المخزن.")
        with open(dst, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                got += len(chunk)
                if got > MAX_DOWNLOAD:
                    raise UploadError("الفيديو أكبر من 700 ميغابايت.")
                f.write(chunk)
    return dst


def probe(path: Path) -> dict:
    p = _run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height",
              "-of", "json", str(path)], "فحص الفيديو")
    d = json.loads(p.stdout or "{}")
    vs = [s for s in d.get("streams", []) if s.get("codec_type") == "video"]
    if not vs:
        raise UploadError("الملف لا يحوي فيديو.")
    return {"duration": float(d.get("format", {}).get("duration") or 0), "w": int(vs[0].get("width") or 0), "h": int(vs[0].get("height") or 0),
            "audio": any(s.get("codec_type") == "audio" for s in d.get("streams", []))}


def normalize(src: Path, out: Path, max_bytes: int = MAX_OUTPUT) -> Path:
    """H.264/AAC مناسب لكل المنصات، بحجم تحت MAX_OUTPUT. يصلح تدوير الجوال ويُبقي النسبة كما صُوّر."""
    info = probe(src)
    dur = info["duration"]
    if dur < MIN_SECONDS:
        raise UploadError(f"الفيديو أقصر من {MIN_SECONDS} ثوانٍ.")
    kbps = int(max_bytes * 8 / dur / 1000) - AUDIO_KBPS
    if kbps < MIN_VIDEO_KBPS:
        raise UploadError(f"الفيديو طويل ({dur / 60:.0f} دقيقة) فلا يتّسع بجودة مقبولة. اقصره أو قسّمه.")
    kbps = min(kbps, 6000)
    f = "min(1\\,1920/max(iw\\,ih))"                  # لا تكبير، ولا يزيد الضلع الطويل عن 1920
    vf = f"scale=trunc(iw*{f}/2)*2:trunc(ih*{f}/2)*2,format=yuv420p"
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(src), "-vf", vf, "-r", "30", "-c:v", "libx264", "-preset", "veryfast",
           "-crf", "21", "-maxrate", f"{kbps}k", "-bufsize", f"{kbps * 2}k", "-c:a", "aac", "-b:a", f"{AUDIO_KBPS}k", "-ar", "44100", "-ac", "2",
           "-movflags", "+faststart", str(out)]
    _run(cmd, "تحويل الفيديو")
    if out.stat().st_size > 98 * 1024 * 1024:
        raise UploadError("الفيديو بعد التحويل أكبر من 98 ميغابايت.")
    return out


def render_reel(post: dict, out_dir: Path) -> Path:
    """يُرجع ملف mp4 جاهزاً للنشر لهذا المنشور (يُنزَّل ويُحوَّل)."""
    img = post["image"]
    work = OUT_DIR / "_upload"
    ext = Path(str(img["video_url"]).split("?")[0]).suffix.lower() or ".mp4"
    src = download(img["video_url"], work / f"{post['id']}-src{ext}")
    out_dir.mkdir(parents=True, exist_ok=True)
    limit = TELEGRAM_OUTPUT if "telegram" in (post.get("platforms") or {}) else MAX_OUTPUT
    out = normalize(src, out_dir / f"{post['id']}.mp4", limit)
    src.unlink(missing_ok=True)
    print(f"[{post['id']}] فيديو مرفوع: {out.stat().st_size // 1024} KB")
    return out


def render_poster(post: dict, out_png: Path) -> Path:
    """لقطة غلاف للوحة من الفيديو نفسه (ffmpeg يقرأ الرابط مباشرة)، وإلا بطاقة داكنة بمثلث تشغيل."""
    from PIL import Image, ImageDraw
    out_png.parent.mkdir(parents=True, exist_ok=True)
    url = str(post["image"]["video_url"])
    for ss in ("1.0", "0"):
        try:
            _run(["ffmpeg", "-v", "error", "-y", "-ss", ss, "-i", url, "-frames:v", "1", "-vf", "scale='min(720,iw)':-2", str(out_png)],
                 "لقطة الغلاف", timeout=60)
            if out_png.exists() and out_png.stat().st_size > 2000:
                return out_png
        except (UploadError, subprocess.TimeoutExpired, OSError):   # OSError: ffmpeg غير مثبت
            continue
    im = Image.new("RGB", (720, 1280), (19, 27, 46))
    d = ImageDraw.Draw(im)
    d.ellipse((260, 540, 460, 740), fill=(99, 102, 241))
    d.polygon([(330, 585), (330, 695), (425, 640)], fill=(255, 255, 255))
    im.save(out_png)
    return out_png
