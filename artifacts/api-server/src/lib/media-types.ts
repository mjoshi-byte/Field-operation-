export const photos = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"]);
export const videos = new Set(["video/mp4", "video/quicktime", "video/x-m4v", "video/webm", "video/x-msvideo", "video/avi", "video/x-matroska", "video/3gpp", "video/3gp"]);
// PDF.js fetches the bytes directly; PDFs don't need inline navigation privileges.
const inline = new Set([...photos, ...videos, "image/gif", "image/avif", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm"]);
export function fileHeaders(contentType: string | undefined, name: string | undefined, download: boolean) {
  const type = contentType?.toLowerCase() ?? "";
  const allowed = inline.has(type);
  const safe = name?.replace(/[^\w.\- ()]/g, "_").slice(0, 200);
  return {
    "Content-Type": allowed ? type : "application/octet-stream",
    "Content-Disposition": `${download || !allowed ? "attachment" : "inline"}${safe ? `; filename="${safe}"` : ""}`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Cache-Control": "private, no-store",
  };
}
