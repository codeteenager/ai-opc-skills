// A visible save button or an editor URL alone is not proof of persistence.
export function isDraftSaveUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && (parsed.hostname === "juejin.cn" || parsed.hostname.endsWith(".juejin.cn")) &&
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

export function draftEditorUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "juejin.cn"
      || parsed.port || !/^\/editor\/drafts\/[1-9]\d*$/.test(parsed.pathname)) return undefined;
    return `${parsed.origin}${parsed.pathname}`;
  } catch { return undefined; }
}

export function isImageUploadUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const validHost = host === "bytedanceapi.com" || host.endsWith(".bytedanceapi.com")
      || ((host === "juejin.cn" || host.endsWith(".juejin.cn")) && /upload/i.test(parsed.pathname) && /image/i.test(parsed.pathname));
    return parsed.protocol === "https:" && validHost;
  } catch { return false; }
}
export function uploadedImageUri(url: string, status: number, payload: unknown): string | undefined {
  try {
    if (!isImageUploadUrl(url) || status < 200 || status >= 300) return undefined;
    const p = payload as { ResponseMetadata?: { Error?: unknown }; Result?: { Results?: Array<{ Uri?: unknown; Error?: unknown }> } };
    const results = p?.Result?.Results;
    if (p?.ResponseMetadata?.Error || !Array.isArray(results) || results.length !== 1 || results[0]?.Error) return undefined;
    const uri = results[0]?.Uri;
    if (typeof uri !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$/.test(uri)
      || uri.split("/").some(part => part === "." || part === "..")) return undefined;
    return uri;
  } catch { return undefined; }
}
