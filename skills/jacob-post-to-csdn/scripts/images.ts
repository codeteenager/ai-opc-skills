import fs from "node:fs";
import path from "node:path";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { Root, RootContent, Definition, Image, ImageReference } from "mdast";

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".bmp": "image/bmp", ".svg": "image/svg+xml",
};
// Extension-based MIME metadata only; this does not convert or validate image bytes.
export function imageMimeType(file: string): string | undefined {
  return IMAGE_MIME[path.extname(file).toLowerCase()];
}

export function inspectImages(body: string, baseDir: string) {
  const tree = unified().use(remarkParse).parse(body) as Root;
  const definitions = new Map<string, Definition>();
  const nodes: Array<Image | ImageReference> = [];
  function visit(node: Root | RootContent) {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if (node.type === "image" || node.type === "imageReference") nodes.push(node);
    if ("children" in node) for (const child of node.children) visit(child as RootContent);
  }
  visit(tree);
  return nodes.map((node, index) => {
    const definition = node.type === "imageReference" ? definitions.get(node.identifier) : undefined;
    const url = node.type === "image" ? node.url : definition?.url;
    const remote = !!url && /^(?:https?:|data:|\/\/)/i.test(url);
    const unsupported = !!url && /^[a-z][a-z0-9+.-]*:/i.test(url) && !remote;
    let localPath: string | undefined;
    let warning: string | undefined;
    if (!url) warning = "图片引用缺少定义";
    else if (unsupported) warning = "不支持的图片 URL 协议";
    else if (!remote) {
      try {
        localPath = path.resolve(baseDir, decodeURIComponent(url.split(/[?#]/, 1)[0]));
        if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) warning = "本地图片不存在或不是文件";
        else if (!imageMimeType(localPath)) warning = "文件扩展名不是支持的图片格式；不得自动上传";
      } catch { warning = "图片路径无法解析或访问"; }
    }
    return {
      id: `image-${index + 1}`, alt: node.alt, url, localPath,
      title: node.type === "image" ? node.title : definition?.title,
      kind: remote ? "remote" : unsupported || !url ? "unsupported" : "local",
      reference: node.type === "imageReference" ? node.identifier : undefined,
      // Offsets refer to the prepared body, not the original file with frontmatter.
      sourceRange: [node.position?.start.offset, node.position?.end.offset],
      definitionRange: definition ? [definition.position?.start.offset, definition.position?.end.offset] : undefined,
      warning,
    };
  });
}

export function rewriteImages(body: string, replacements: Array<{ range: Array<number | undefined>; value: string }>): string {
  let result = body;
  for (const item of [...replacements].sort((a, b) => b.range[0]! - a.range[0]!)) {
    const [start, end] = item.range;
    if (start === undefined || end === undefined || start < 0 || end < start || end > body.length) throw new Error("图片源范围无效");
    result = result.slice(0, start) + item.value + result.slice(end);
  }
  return result;
}

// Preserve inline alt/title syntax, including escaped or balanced parentheses.
export function replaceImageDestination(source: string, destination: string): string {
  let bracketDepth = 1, close = -1;
  for (let i = 2; i < source.length; i++) {
    if (source[i] === "\\") { i++; continue; }
    if (source[i] === "[") bracketDepth++;
    if (source[i] === "]" && --bracketDepth === 0) { close = i; break; }
  }
  if (close < 0 || source[close + 1] !== "(") throw new Error("无法定位行内图片目标");
  let start = close + 2;
  while (/\s/.test(source[start] || "") && start < source.length) start++;
  let end = start;
  if (source[start] === "<") {
    end++;
    while (end < source.length && source[end] !== ">") { if (source[end] === "\\") end++; end++; }
    if (source[end] !== ">") throw new Error("图片目标未闭合");
    end++;
  } else {
    let depth = 0;
    while (end < source.length) {
      const c = source[end];
      if (c === "\\") { end += 2; continue; }
      if (c === "(") depth++;
      else if (c === ")") { if (depth === 0) break; depth--; }
      else if (/\s/.test(c) && depth === 0) break;
      end++;
    }
  }
  if (end >= source.length) throw new Error("图片目标未闭合");
  return source.slice(0, start) + destination + source.slice(end);
}
