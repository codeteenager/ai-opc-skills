/** Encode literal text for the API's HTML content field, without Markdown parsing. */
export function textToWechatHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\r\n|\r|\n/g, "<br>");
  return `<div style="white-space: pre-wrap;">${escaped}</div>`;
}

export function validateImageText(title: string, content: string, imageCount: number): void {
  if (!title) throw new Error("Title is required (use --title)");
  if (!content) throw new Error("Content is required (use --content)");
  if (title.length > 20) throw new Error("Title exceeds 20 chars; shorten it explicitly. Input is not auto-truncated.");
  if (content.length > 1000) throw new Error("Content exceeds 1000 chars; shorten it explicitly. Input is not auto-truncated.");
  if (imageCount < 1 || imageCount > 9) throw new Error("Image-text posts require 1-9 images.");
}
