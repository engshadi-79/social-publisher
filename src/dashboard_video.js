// ---- «فيديو من عندي»: ترفع فيديو صوّرته بنفسك (بلا ذكاء اصطناعي) فيُجدوَل ويُنشر كما هو ----
// الرفع مباشرة من المتصفح إلى Vercel Blob عبر /api/upload (يتجاوز حدّ 4.5MB لطلبات الدوال)،
// ثم يُكتب رابط الفيديو في مسودة بالطابور. يُحوَّل وقت النشر فقط إلى صيغة تقبلها المنصات (src/uploaded.py).
const VU_LIMITS = { threads: 500, instagram: 2200, linkedin: 3000, facebook: 63000, telegram: 4096 };
const VU_SECONDS = { threads: 300, instagram: 900 };      // أقصى مدة تقبلها المنصة
let vuUpload = null, vuDur = 0;

async function vuLoadLib() {
  if (vuUpload) return vuUpload;
  const m = await import("/blob-client.js");
  vuUpload = m.upload; return vuUpload;
}
// هل المخزن مربوط؟ الخادم يردّ 501 إن لم يُربط (نرسل نبضة بلا محتوى فيردّ 400 إن كان مربوطاً)
async function vuProbe() {
  const box = $("vuSetup"); if (!box || !PROXY) return;
  try {
    const r = await fetch("/api/upload", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" });
    box.hidden = r.status !== 501;
  } catch (e) { /* بلا اتصال: لا نعرض شيئاً */ }
}
function vuFmtSize(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + " ميغابايت" : Math.round(n / 1e3) + " كيلوبايت"; }
function vuCount() {
  const n = $("vuText").value.length, bad = ["threads", "instagram", "linkedin"].filter((k) => $("vu_" + k).checked && n > VU_LIMITS[k]);
  $("vuCount").textContent = n + " حرفاً" + (bad.length ? " — يتجاوز حدّ " + bad.map((k) => PLAT_NAME[k]).join(" و") + " (" + bad.map((k) => VU_LIMITS[k]).join(" / ") + ")" : "");
}
function vuReady() {
  if ($("vuWhen") && !$("vuWhen").value) {
    const d = new Date(Date.now() + 864e5);
    $("vuWhen").value = ymd(d) + "T18:00";
  }
  accPicker("vuAcc", null);
}

if ($("vuGo")) {
  vuReady(); vuProbe(); vuCount();
  $("vuText").oninput = vuCount; ["threads", "instagram", "linkedin"].forEach((k) => ($("vu_" + k).onchange = vuCount));
  $("vuFile").onchange = () => {
    vuDur = 0;
    const f = $("vuFile").files[0]; if (!f) { $("vuInfo").textContent = ""; return; }
    $("vuInfo").textContent = f.name + " · " + vuFmtSize(f.size);
    if (!$("vuTitle").value) $("vuTitle").value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    const v = document.createElement("video"); v.preload = "metadata"; v.src = URL.createObjectURL(f);
    v.onloadedmetadata = () => { const d = Math.round(v.duration); vuDur = d; $("vuInfo").textContent += " · " + Math.floor(d / 60) + ":" + String(d % 60).padStart(2, "0") + " · " + v.videoWidth + "×" + v.videoHeight;
      if (d < 3) $("vuInfo").textContent += " ⚠️ أقصر من 3 ثوانٍ";
      URL.revokeObjectURL(v.src); };
  };
  $("vuGo").onclick = async () => {
    const m = $("vuMsg"), f = $("vuFile").files[0], title = $("vuTitle").value.trim(), text = $("vuText").value.trim(), when = $("vuWhen").value.replace("T", " ");
    const plats = ["facebook", "instagram", "threads", "linkedin", "telegram"].filter((k) => $("vu_" + k).checked);
    const err = !f ? "اختر ملف الفيديو." : !/^video\//.test(f.type) && !/\.(mp4|mov|m4v|webm)$/i.test(f.name) ? "الملف ليس فيديو." : f.size > 700e6 ? "الفيديو أكبر من 700 ميغابايت." :
      !title ? "اكتب عنواناً داخلياً (يظهر في اللوحة فقط)." : !text ? "اكتب نص المنشور." : !plats.length ? "اختر منصة واحدة على الأقل." : !when ? "اختر الموعد." :
      vuDur && vuDur < 3 ? "الفيديو أقصر من 3 ثوانٍ." :
      plats.some((k) => vuDur > (VU_SECONDS[k] || 1e9)) ? "الفيديو أطول من حدّ " + plats.filter((k) => vuDur > (VU_SECONDS[k] || 1e9)).map((k) => PLAT_NAME[k] + " (" + VU_SECONDS[k] / 60 + " دقيقة)").join(" و") + ". قصّره أو ألغِ المنصة." :
      plats.some((k) => text.length > VU_LIMITS[k]) ? "النص أطول من حدّ منصة مختارة." : "";
    if (err) { say(m, err, false); return; }
    let targets; try { targets = readTargets("vuAcc", plats); } catch (e3) { say(m, e3.message, false); return; }
    $("vuGo").disabled = true; const bar = $("vuProg"); bar.hidden = false; bar.value = 0;
    try {
      say(m, "جارٍ تحميل مكتبة الرفع…", true);
      const upload = await vuLoadLib().catch(() => { throw new Error("تعذّر تحميل مكتبة الرفع (تحقق من الاتصال بالإنترنت ثم أعد المحاولة)."); });
      const base = f.name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "video";
      const name = "uploads/" + Date.now().toString(36) + "-" + (/\.[A-Za-z0-9]{2,4}$/.test(base) ? base : base + ".mp4");
      say(m, "جارٍ رفع الفيديو… لا تغلق الصفحة.", true);
      const blob = await upload(name, f, { access: "public", handleUploadUrl: "/api/upload", multipart: f.size > 20e6, contentType: f.type || "video/mp4",
        onUploadProgress: (p) => { bar.value = p.percentage; say(m, "جارٍ رفع الفيديو… " + Math.round(p.percentage) + "%", true); } });
      say(m, "تم الرفع ✓ جارٍ إنشاء المسودة…", true);
      const id = when.slice(0, 10) + "-v" + Date.now().toString(36).slice(-4);
      const post = { id, approved: false, publish_at: when, template: "reel", targets,
        image: { title, body: "", style: "upload", video_url: blob.url, seed: 1 }, platforms: Object.fromEntries(plats.map((k) => [k, text])) };
      await edit((x) => (x.endsWith("\n") ? x : x + "\n") + serializePost(post), "queue: uploaded video " + id, QFILE);
      say(m, "أُنشئت مسودة ✅ تظهر في «طابور المراجعة» خلال دقائق، فشاهد الفيديو ثم وافق. لا يُنشر شيء قبل موافقتك.", true);
      ["vuFile", "vuTitle", "vuText"].forEach((i) => ($(i).value = "")); $("vuInfo").textContent = ""; vuCount();
    } catch (e) {
      const msg = String((e && e.message) || e);
      say(m, /blob-not-configured|501/.test(msg) ? "مخزن الفيديو غير مربوط بعد: اتبع الخطوات في المربع الأحمر أعلاه." : /401|unauthor/i.test(msg) ? "انتهت الجلسة، سجّل الدخول من جديد." : "تعذّر الرفع: " + msg, false);
      vuProbe();
    }
    $("vuGo").disabled = false; bar.hidden = true;
  };
}
