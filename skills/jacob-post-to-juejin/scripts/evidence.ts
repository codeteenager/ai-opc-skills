// A visible save button or an editor URL alone is not proof of persistence.
export function isDraftSaveUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.hostname === "juejin.cn" || parsed.hostname.endsWith(".juejin.cn")) &&
      /^\/content_api\/v\d+\/article_draft\/(?:create|update)\/?$/i.test(parsed.pathname);
  } catch { return false; }
}
export function isDraftSavePayload(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as Record<string, unknown>;
  return p.err_no === 0;
}
export function isDraftSaveResponse(url: string, status: number, payload: unknown): boolean {
  return status >= 200 && status < 300 && isDraftSaveUrl(url) && isDraftSavePayload(payload);
}
