// رفع فيديو المالك من اللوحة مباشرة إلى Vercel Blob (يتجاوز حدّ 4.5MB لطلبات الدوال).
// المتصفح يطلب من هنا «رمز رفع» قصير العمر، ثم يرفع الملف بنفسه إلى المخزن: الدالة لا تمرّر بايتات الفيديو.
// محمي بجلسة اللوحة (الكوكي) كباقي الدوال، ولا يقبل إلا الفيديو (والصور). المخزن يُربط من Vercel ← Storage ← Blob.
const { createHmac, timingSafeEqual } = require('node:crypto');
const { handleUpload } = require('@vercel/blob/client');

const sessionToken = (pw) => createHmac('sha256', pw).update('social-dashboard-session-v1').digest('hex');
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const cookieOf = (req, name) => {
  const m = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
};

const MAX_BYTES = 700 * 1024 * 1024;   // يطابق حدّ التنزيل في src/uploaded.py

module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  const pw = process.env.DASHBOARD_PASSWORD || '';
  if (!pw || !eq(cookieOf(req, 'dash_auth'), sessionToken(pw))) return res.status(401).json({ error: 'unauthorized' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(501).json({ error: 'blob-not-configured' });
  try {
    const json = await handleUpload({
      body: req.body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^uploads\/[A-Za-z0-9._\-]+$/.test(pathname)) throw new Error('مسار غير مسموح');
        return {
          allowedContentTypes: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/mpeg', 'video/3gpp'],
          maximumSizeInBytes: MAX_BYTES,
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {},   // لا نحتاج رجوعاً من المخزن: الرابط يعود للمتصفح مباشرة
    });
    return res.status(200).json(json);
  } catch (e) {
    return res.status(400).json({ error: String((e && e.message) || e).slice(0, 300) });
  }
};
