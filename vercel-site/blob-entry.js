// تُحزَم إلى public/blob-client.js (npm run build:blob) فلا تحمّل اللوحة كوداً من موقع خارجي
export { uploadPresigned as upload } from "@vercel/blob/client";
