import { textToWechatHtml } from "./wechat-text.ts";
import fs from "node:fs";
import path from "node:path";
import {
  loadWechatExtendConfig,
  resolveAccount,
  loadCredentials,
} from "./wechat-extend-config.ts";
import {
  type WechatUploadAsset,
  prepareWechatBodyImageUpload,
  needsWechatBodyImageProcessing,
} from "./wechat-image-processor.ts";
import { loadUploadAsset } from "./wechat-image-loader.ts";
import { wechatHttp, buildMultipart, type WechatClient } from "./wechat-http.ts";

interface AccessTokenResponse {
  access_token?: string;
  errcode?: number;
  errmsg?: string;
}

interface UploadResponse {
  media_id: string;
  url: string;
  errcode?: number;
  errmsg?: string;
}

interface PublishResponse {
  media_id?: string;
  errcode?: number;
  errmsg?: string;
}

type ArticleType = "news" | "newspic";

interface ArticleOptions {
  title: string;
  author?: string;
  digest?: string;
  content: string;
  plainContent?: string;
  thumbMediaId: string;
  articleType: ArticleType;
  contentSourceUrl?: string;
  imageMediaIds?: string[];
  needOpenComment?: number;
  onlyFansCanComment?: number;
}

const TOKEN_URL = "https://api.weixin.qq.com/cgi-bin/token";
const UPLOAD_BODY_IMG_URL = "https://api.weixin.qq.com/cgi-bin/media/uploadimg";
const UPLOAD_MATERIAL_URL = "https://api.weixin.qq.com/cgi-bin/material/add_material";
const DRAFT_URL = "https://api.weixin.qq.com/cgi-bin/draft/add";

async function fetchAccessToken(
  appId: string,
  appSecret: string,
  client: WechatClient = wechatHttp,
): Promise<string> {
  const url = `${TOKEN_URL}?grant_type=client_credential&appid=${appId}&secret=${appSecret}`;
  const res = await client(url);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Failed to fetch access token: ${res.status}`);
  }
  const data = await res.json<AccessTokenResponse>();
  if (data.errcode) {
    throw new Error(`Access token error ${data.errcode}: ${data.errmsg}`);
  }
  if (!data.access_token) {
    throw new Error("No access_token in response");
  }
  return data.access_token;
}

function toHttpsUrl(url: string | undefined): string {
  if (!url) return "";
  return url.startsWith("http://") ? url.replace(/^http:\/\//i, "https://") : url;
}

function htmlToPlainText(html: string): string {
  if (!html) return "";

  let text = html;

  // 1. 将 <br>, <br/>, <br /> 替换为换行符
  text = text.replace(/<br\s*\/?>/gi, "\n");

  // 2. 将 </p>, </div>, </h1>, </h2>, </h3>, </h4>, </h5>, </h6>, </li> 替换为换行符
  text = text.replace(/<\/(?:p|div|h[1-6]|li|tr|td|th)>/gi, "\n");

  // 3. 去掉所有剩余的 HTML 标签
  text = text.replace(/<[^>]+>/g, "");

  // 4. 解码 HTML 实体
  const entityMap: Record<string, string> = {
    "&nbsp;": " ",
    "&lt;": "<",
    "&gt;": ">",
    "&amp;": "&",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&mdash;": "—",
    "&ndash;": "–",
    "&hellip;": "…",
    "&ldquo;": "“",
    "&rdquo;": "”",
    "&lsquo;": "‘",
    "&rsquo;": "’",
  };
  text = text.replace(/&(?:[a-zA-Z]+|#x[0-9a-fA-F]+|#\d+);/g, (entity) => {
    if (entityMap[entity]) return entityMap[entity];
    const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/);
    if (hexMatch) {
      return String.fromCodePoint(Number.parseInt(hexMatch[1]!, 16));
    }
    const numMatch = entity.match(/^&#(\d+);$/);
    if (numMatch) {
      return String.fromCodePoint(Number.parseInt(numMatch[1]!, 10));
    }
    return entity;
  });

  // 5. 合并多个连续空白字符（空格、制表符、换行）为一个空格
  text = text.replace(/[ \t]+/g, " ");

  // 6. 合并多个连续换行为一个换行
  text = text.replace(/\n{3,}/g, "\n\n");

  // 7. 去掉行首行尾空白
  text = text.split("\n").map(line => line.trim()).join("\n");

  // 8. 最终 trim
  return text.trim();
}

async function uploadImage(
  imagePath: string,
  accessToken: string,
  baseDir?: string,
  uploadType: "body" | "material" = "body",
  client: WechatClient = wechatHttp,
): Promise<UploadResponse> {
  const asset = await loadUploadAsset(imagePath, baseDir);
  let uploadAsset = asset;

  if (uploadType === "body" && needsWechatBodyImageProcessing(asset)) {
    const prepared = await prepareWechatBodyImageUpload(asset);
    uploadAsset = {
      ...asset,
      buffer: prepared.buffer,
      filename: prepared.filename,
      contentType: prepared.contentType,
      fileExt: path.extname(prepared.filename).toLowerCase(),
      fileSize: prepared.buffer.length,
    };
    const note = prepared.processingNotes.join(", ");
    console.error(`[wechat-api] Processed ${asset.filename} for body upload: ${note}`);
  }

  const result = await uploadToWechat(
    uploadAsset.buffer,
    uploadAsset.filename,
    uploadAsset.contentType,
    accessToken,
    uploadType,
    client,
  );

  // media/uploadimg 接口只返回 URL，material/add_material 返回 media_id
  if (uploadType === "body") {
    return {
      url: toHttpsUrl(result.url),
      media_id: "",
    } as UploadResponse;
  } else {
    result.url = toHttpsUrl(result.url);
    return result;
  }
}

async function uploadToWechat(
  fileBuffer: Buffer,
  filename: string,
  contentType: string,
  accessToken: string,
  uploadType: "body" | "material",
  client: WechatClient = wechatHttp,
): Promise<UploadResponse> {
  const multipart = buildMultipart([
    { name: "media", filename, contentType, data: fileBuffer },
  ]);

  const uploadUrl = uploadType === "body" ? UPLOAD_BODY_IMG_URL : UPLOAD_MATERIAL_URL;
  const url = `${uploadUrl}?type=image&access_token=${accessToken}`;
  const res = await client(url, {
    method: "POST",
    headers: { "Content-Type": multipart.contentType },
    body: multipart.body,
  });

  const data = await res.json<UploadResponse>();
  if (data.errcode && data.errcode !== 0) {
    throw new Error(`Upload failed ${data.errcode}: ${data.errmsg}`);
  }

  return data;
}

async function uploadImagesInHtml(
  html: string,
  accessToken: string,
  baseDir: string,
  articleType: ArticleType = "news",
  collectNewsCoverFallback: boolean = false,
  client: WechatClient = wechatHttp,
): Promise<{ html: string; firstCoverMediaId: string; imageMediaIds: string[] }> {
  const imgRegex = /<img[^>]*\ssrc=["']([^"']+)["'][^>]*>/gi;
  const matches = [...html.matchAll(imgRegex)];

  if (matches.length === 0) {
    return { html, firstCoverMediaId: "", imageMediaIds: [] };
  }

  let firstCoverMediaId = "";
  let updatedHtml = html;
  const imageMediaIds: string[] = [];
  const uploadedBySource = new Map<string, UploadResponse>();

  for (const match of matches) {
    const [fullTag, src] = match;
    if (!src) continue;

    if (src.startsWith("https://mmbiz.qpic.cn")) {
      if (collectNewsCoverFallback && !firstCoverMediaId) {
        try {
          const coverResp = await uploadImage(src, accessToken, baseDir, "material", client);
          firstCoverMediaId = coverResp.media_id;
        } catch (err) {
          console.error(`[wechat-api] Failed to reuse existing WeChat image as cover: ${src}`, err);
        }
      }
      continue;
    }

    const localPathMatch = fullTag.match(/data-local-path=["']([^"']+)["']/);
    const imagePath = localPathMatch ? localPathMatch[1]! : src;

    console.error(`[wechat-api] Uploading body image: ${imagePath}`);
    try {
      let resp = uploadedBySource.get(imagePath);
      if (!resp) {
        resp = await uploadImage(imagePath, accessToken, baseDir, "body", client);
        uploadedBySource.set(imagePath, resp);
      }
      const newTag = fullTag
        .replace(/\ssrc=["'][^"']+["']/, ` src="${resp.url}"`)
        .replace(/\sdata-local-path=["'][^"']+["']/, "");
      updatedHtml = updatedHtml.replace(fullTag, newTag);
      const shouldUploadMaterial = articleType === "newspic" || (collectNewsCoverFallback && !firstCoverMediaId);
      if (shouldUploadMaterial) {
        let materialResp = uploadedBySource.get(`${imagePath}:material`);
        if (!materialResp) {
          materialResp = await uploadImage(imagePath, accessToken, baseDir, "material", client);
          uploadedBySource.set(`${imagePath}:material`, materialResp);
        }
        if (articleType === "newspic" && materialResp.media_id) {
          imageMediaIds.push(materialResp.media_id);
        }
        if (collectNewsCoverFallback && !firstCoverMediaId && materialResp.media_id) {
          firstCoverMediaId = materialResp.media_id;
        }
      }
    } catch (err) {
      console.error(`[wechat-api] Failed to upload ${imagePath}:`, err);
      if (err instanceof Error && err.message.includes("Cannot convert .svg image")) throw err;
    }
  }

  return { html: updatedHtml, firstCoverMediaId, imageMediaIds };
}

async function publishToDraft(
  options: ArticleOptions,
  accessToken: string,
  client: WechatClient = wechatHttp,
): Promise<PublishResponse> {
  const url = `${DRAFT_URL}?access_token=${accessToken}`;

  let article: Record<string, unknown>;

  const noc = options.needOpenComment ?? 1;
  const ofcc = options.onlyFansCanComment ?? 0;

  if (options.articleType === "newspic") {
    if (!options.imageMediaIds || options.imageMediaIds.length === 0) {
      throw new Error("newspic requires at least one image");
    }
    // newspic 的 content 应该是纯文本，需要：
    // 1. 去掉 HTML 标签
    // 2. 解码 HTML 实体（&nbsp;、&lt; 等）
    // 3. 合并多余空白字符
    const plainContent = options.plainContent ?? htmlToPlainText(options.content);
    article = {
      article_type: "newspic",
      title: options.title,
      content: plainContent,
      need_open_comment: noc,
      only_fans_can_comment: ofcc,
      image_info: {
        image_list: options.imageMediaIds.map(id => ({ image_media_id: id })),
      },
    };
    if (options.author) article.author = options.author;
  } else {
    article = {
      article_type: "news",
      title: options.title,
      content: options.content,
      thumb_media_id: options.thumbMediaId,
      need_open_comment: noc,
      only_fans_can_comment: ofcc,
    };
    if (options.author) article.author = options.author;
    if (options.digest) article.digest = options.digest;
    if (options.contentSourceUrl) article.content_source_url = options.contentSourceUrl;
  }

  const res = await client(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ articles: [article] }),
  });

  const data = await res.json<PublishResponse>();
  if (data.errcode && data.errcode !== 0) {
    throw new Error(`Publish failed ${data.errcode}: ${data.errmsg}`);
  }

  return data;
}

function extractHtmlContent(htmlPath: string): string {
  const html = fs.readFileSync(htmlPath, "utf-8");
  const match = html.match(/<div id="output">([\s\S]*?)<\/div>\s*<\/body>/);
  if (match) {
    return match[1]!.trim();
  }
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return bodyMatch ? bodyMatch[1]!.trim() : html;
}

function printUsage(): never {
  console.log(`Save a WeChat draft using literal text or existing HTML (no Markdown rendering).

Usage:
  bun wechat-api.ts --title "标题" --content "原文内容" --cover cover.png
  bun wechat-api.ts article.txt --title "标题" --cover cover.png
  bun wechat-api.ts article.html [--title "标题"] [--cover cover.png]

Options:
  --content <text>    Literal body text; mutually exclusive with a file
  --title <text>      Title (required for text input)
  --author <name>     Author
  --summary <text>    Summary (passed unchanged)
  --source-url <url>  Original article URL
  --cover <path|url>  Cover image; defaults to first body image
  --image <path|url>  Append a body image; repeatable
  --type news|newspic Article type (default: news)
  --account <alias>   Select account
  --dry-run          Inspect content without uploading or creating a draft

Non-HTML files (including .md) are read literally. Markdown syntax, links,
spacing and line breaks are not parsed or reformatted. No title/summary is generated.
Credentials: account config, environment variables, or .jacob-skills/.env.
`);
  process.exit(0);
}

interface CliArgs {
  filePath: string;
  isHtml: boolean;
  articleType: ArticleType;
  title?: string;
  author?: string;
  summary?: string;
  sourceUrl?: string;
  content?: string;
  images: string[];
  cover?: string;
  account?: string;
  dryRun: boolean;

}

function parseArgs(argv: string[]): CliArgs {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    printUsage();
  }

  const args: CliArgs = {
    filePath: "",
    isHtml: false,
    articleType: "news",
    images: [],
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--type" && argv[i + 1]) {
      const t = argv[++i]!.toLowerCase();
      if (t === "news" || t === "newspic") {
        args.articleType = t;
      } else throw new Error("--type must be news or newspic");
    } else if (arg === "--title" && argv[i + 1]) {
      args.title = argv[++i];
    } else if (arg === "--author" && argv[i + 1]) {
      args.author = argv[++i];
    } else if (arg === "--summary" && argv[i + 1]) {
      args.summary = argv[++i];
    } else if (arg === "--source-url" && argv[i + 1]) {
      args.sourceUrl = argv[++i];
    } else if (arg === "--content" && argv[i + 1] !== undefined) {
      args.content = argv[++i];
    } else if (arg === "--image" && argv[i + 1]) {
      args.images.push(argv[++i]!);
    } else if (arg === "--cover" && argv[i + 1]) {
      args.cover = argv[++i];
    } else if (arg === "--account" && argv[i + 1]) {
      args.account = argv[++i];
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option or missing value: ${arg}. Use --content for literal text; Markdown rendering options are no longer supported.`);
    } else {
      if (args.filePath) throw new Error("Only one input file is supported");
      args.filePath = arg;
    }
  }

  if (args.content !== undefined && args.filePath) {
    throw new Error("Use either --content or an input file, not both");
  }
  if (args.content === undefined && !args.filePath) {
    throw new Error("Provide --content or an input file");
  }

  args.isHtml = args.filePath.toLowerCase().endsWith(".html");

  return args;
}

function extractHtmlTitle(html: string): string {
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  if (titleMatch) return titleMatch[1]!;
  const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1Match) return h1Match[1]!.replace(/<[^>]+>/g, "").trim();
  return "";
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const filePath = args.filePath ? path.resolve(args.filePath) : undefined;
  if (filePath && !fs.existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
  const baseDir = filePath ? path.dirname(filePath) : process.cwd();
  let title = args.title || "";
  let author = args.author || "";
  const digest = args.summary || "";
  const sourceUrl = args.sourceUrl || "";
  const sourceContent = args.content ?? fs.readFileSync(filePath!, "utf-8");
  if (!sourceContent) throw new Error("Content must not be empty");
  let htmlContent = args.isHtml ? extractHtmlContent(filePath!) : textToWechatHtml(sourceContent);
  if (!title && args.isHtml) title = extractHtmlTitle(sourceContent);

  if (!title) {
    console.error("Error: No title found. Provide via --title or an HTML <title> tag.");
    process.exit(1);
  }

  console.error(`[wechat-api] Title: ${title}`);
  if (author) console.error(`[wechat-api] Author: ${author}`);
  if (digest) console.error(`[wechat-api] Digest: ${digest.slice(0, 50)}...`);
  if (sourceUrl) console.error(`[wechat-api] Source URL: ${sourceUrl}`);
  console.error(`[wechat-api] Type: ${args.articleType}`);

  const extConfig = loadWechatExtendConfig();
  const resolved = resolveAccount(extConfig, args.account);
  if (resolved.name) console.error(`[wechat-api] Account: ${resolved.name} (${resolved.alias})`);

  if (!author && resolved.default_author) author = resolved.default_author;

  if (args.dryRun) {
    console.log(JSON.stringify({
      articleType: args.articleType,
      title,
      author: author || undefined,
      digest: digest || undefined,
      sourceUrl: sourceUrl || undefined,
      inputPath: filePath,
      inputType: args.isHtml ? "html" : "text",
      content: args.isHtml ? htmlContent : sourceContent,
      htmlContent,
      contentLength: htmlContent.length,
      imageCount: args.images.length,
      account: resolved.alias || undefined,
    }, null, 2));
    return;
  }

  const creds = loadCredentials(resolved);
  for (const skippedSource of creds.skippedSources) {
    console.error(`[wechat-api] Skipped incomplete credential source: ${skippedSource}`);
  }
  console.error(`[wechat-api] Credentials source: ${creds.source}`);

  const coverPath = args.cover && !/^https?:\/\//i.test(args.cover)
    ? path.resolve(process.cwd(), args.cover)
    : args.cover;
  const needNewsCoverFallback = args.articleType === "news" && !coverPath;

  const client = wechatHttp;
  console.error("[wechat-api] Fetching access token...");
  const accessToken = await fetchAccessToken(creds.appId, creds.appSecret, client);

  console.error("[wechat-api] Uploading body images...");
  let { html: processedHtml, firstCoverMediaId, imageMediaIds } = await uploadImagesInHtml(
    htmlContent,
    accessToken,
    baseDir,
    args.articleType,
    needNewsCoverFallback,
    client,
  );
  htmlContent = processedHtml;
  for (const image of args.images) {
    const body = await uploadImage(image, accessToken, process.cwd(), "body", client);
    htmlContent += `<img src="${body.url}">`;
    if (args.articleType === "newspic" || (needNewsCoverFallback && !firstCoverMediaId)) {
      const material = await uploadImage(image, accessToken, process.cwd(), "material", client);
      if (args.articleType === "newspic") imageMediaIds.push(material.media_id);
      if (!firstCoverMediaId) firstCoverMediaId = material.media_id;
    }
  }

  let thumbMediaId = "";

  if (coverPath) {
    console.error(`[wechat-api] Uploading cover: ${coverPath}`);
    const coverResp = await uploadImage(coverPath, accessToken, baseDir, "material", client);
    thumbMediaId = coverResp.media_id;
    console.error(`[wechat-api] Cover uploaded successfully, media_id: ${thumbMediaId}`);
  } else if (firstCoverMediaId && args.articleType === "news") {
    thumbMediaId = firstCoverMediaId;
    console.error(`[wechat-api] Using first body image as cover (fallback), media_id: ${thumbMediaId}`);
  }

  if (args.articleType === "news" && !thumbMediaId) {
    throw new Error("No cover image. Provide via --cover, --image, or an image in HTML content.");
  }

  if (args.articleType === "newspic" && imageMediaIds.length === 0) {
    throw new Error("newspic requires at least one image in content.");
  }

  console.error("[wechat-api] Publishing to draft...");
  const result = await publishToDraft({
    title,
    author: author || undefined,
    digest: digest || undefined,
    content: htmlContent,
    plainContent: args.isHtml ? undefined : sourceContent,
    thumbMediaId,
    articleType: args.articleType,
    contentSourceUrl: sourceUrl || undefined,
    imageMediaIds: args.articleType === "newspic" ? imageMediaIds : undefined,
    needOpenComment: resolved.need_open_comment,
    onlyFansCanComment: resolved.only_fans_can_comment,
  }, accessToken, client);

  console.log(JSON.stringify({
    success: true,
    media_id: result.media_id,
    title,
    articleType: args.articleType,
    method: "api",
  }, null, 2));

  console.error(`[wechat-api] Published successfully! media_id: ${result.media_id}`);
}

await main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
