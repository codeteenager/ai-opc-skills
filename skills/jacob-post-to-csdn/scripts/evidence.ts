// Responses are auxiliary evidence. Only independent editor readback proves final persistence.
export function isDraftSaveUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'bizapi.csdn.net' && !u.port &&
      /^\/blog-console-api\/(?:v1\/postedit|v3\/mdeditor)\/savearticle\/?$/i.test(u.pathname);
  } catch { return false; }
}
export function draftId(payload: unknown): string | undefined {
  const p = payload as {code?: unknown; data?: {article_id?: unknown; articleId?: unknown; id?: unknown}};
  if (p?.code !== 200) return undefined;
  const id = p.data?.article_id ?? p.data?.articleId ?? p.data?.id;
  return (typeof id === 'string' || typeof id === 'number') && /^[1-9]\d*$/.test(String(id)) ? String(id) : undefined;
}
export function isDraftSavePayload(payload: unknown): boolean { return !!draftId(payload); }
export function isDraftSaveResponse(url: string, status: number, payload: unknown): boolean {
  return status >= 200 && status < 300 && isDraftSaveUrl(url) && isDraftSavePayload(payload);
}
export function draftEditorUrl(url: string): string | undefined {
  try {
    const u = new URL(url), ids = u.searchParams.getAll('articleId');
    if (u.protocol !== 'https:' || u.hostname !== 'editor.csdn.net' || u.port || u.pathname !== '/md/' || ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0])) return undefined;
    return `https://editor.csdn.net/md/?articleId=${ids[0]}`;
  } catch { return undefined; }
}
export function isImageUploadUrl(url: string): boolean {
  try {
    const u = new URL(url), host = u.hostname;
    return u.protocol === 'https:' && !u.port && host !== 'img-home.csdnimg.cn' &&
      ((host.endsWith('.csdn.net') || host.endsWith('.csdnimg.cn')) && /upload|direct|kyc/i.test(u.pathname)
        || host.endsWith('.myhuaweicloud.com'));
  } catch { return false; }
}
export function uploadedImageUrl(url: string, status: number, payload: unknown): string | undefined {
  if (!isImageUploadUrl(url) || status < 200 || status >= 300) return undefined;
  const p = payload as {code?: unknown; success?: unknown; data?: {imageUrl?: unknown; url?: unknown; direct_url?: unknown} | string; imageUrl?: unknown; url?: unknown};
  if (!p || (p.code !== undefined && p.code !== 200 && p.code !== 0) || p.success === false) return undefined;
  const d = p.data;
  const values = [typeof d === 'string' ? d : d?.imageUrl, typeof d === 'object' ? d?.url : undefined,
    typeof d === 'object' ? d?.direct_url : undefined, p.imageUrl, p.url].filter(v => typeof v === 'string');
  const urls = new Set(values);
  if (urls.size !== 1) return undefined;
  const candidate = [...urls][0] as string;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.csdnimg.cn') || u.hostname === 'img-home.csdnimg.cn'
      || u.username || u.password || u.port || u.pathname === '/') return undefined;
    return candidate;
  } catch { return undefined; }
}
