// Only responses from the draft save endpoints can establish persistence.
export function isDraftSaveUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.hostname === "csdn.net" || parsed.hostname.endsWith(".csdn.net")) &&
      /^\/blog-console-api\/(?:v1\/postedit|v3\/mdeditor)\/savearticle\/?$/i.test(parsed.pathname);
  } catch { return false; }
}
export function isDraftSavePayload(payload: unknown): payload is Record<string, unknown> {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as Record<string, unknown>;
  if (p.code !== 200 || !p.data || typeof p.data !== "object") return false;
  const data = p.data as Record<string, unknown>;
  const id = data.article_id ?? data.articleId ?? data.id;
  return (typeof id === "number" || typeof id === "string") && /^\d+$/.test(String(id)) && Number(id) > 0;
}
export function isDraftSaveResponse(url: string, status: number, payload: unknown): boolean {
  return status >= 200 && status < 300 && isDraftSaveUrl(url) && isDraftSavePayload(payload);
}
export function extractPublishInfo(responses: Array<{ url: string; status: number; payload: unknown }>): { success: boolean; articleId?: string; articleUrl?: string; message?: string } {
  const response = [...responses].reverse().find(r => isDraftSaveResponse(r.url, r.status, r.payload));
  if (!response) return { success: false };
  const payload = response.payload as Record<string, unknown>;
  const data = payload.data as Record<string, unknown>;
  const url = data.articleUrl ?? data.url;
  return { success: true, articleId: String(data.article_id ?? data.articleId ?? data.id),
    articleUrl: typeof url === "string" && /^https?:\/\//.test(url) ? url : undefined,
    message: typeof payload.msg === "string" ? payload.msg : undefined };
}
