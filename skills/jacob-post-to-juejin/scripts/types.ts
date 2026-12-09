export type PostMode = "draft";
export interface AuthFileRef { kind: "cookie" | "storage-state"; path: string }
export interface SkillConfig {
  defaultTimeoutMs?: number; defaultTags?: string[]; defaultColumn?: string;
  defaultVisibility?: string; defaultCategories?: string[]; defaultOriginalFlag?: boolean;
}
export interface PostCliOptions {
  filePath: string; title?: string; tags?: string[]; column?: string; visibility?: string;
  summary?: string; category?: string; original?: boolean; coverPath?: string;
  cookiePath?: string; statePath?: string; headless: boolean; timeoutMs: number;
  dryRun: boolean; outputPath?: string;
}
export interface ArticleInput {
  filePath: string; content: string; body: string; frontmatter: Record<string, unknown>;
  title: string; tags: string[]; column?: string; visibility?: string;
  summary?: string; category?: string; original?: boolean; cover?: string; coverPath?: string;
}
export interface PublishRequest {
  article: ArticleInput; authFile: AuthFileRef; headless: boolean; timeoutMs: number; coverPath?: string;
}
export interface CoverUploadResult { applied: boolean; coverUrl?: string }
export interface PublishResult {
  generatedAt?: string; mode: PostMode; title: string; success: boolean;
  summary?: string; category?: string; tags?: string[]; original?: boolean;
  finalUrl?: string; editorUrl?: string; articleId?: string; articleUrl?: string;
  message?: string; warnings?: string[]; capturedResponses?: Array<{ url: string; status: number }>;
  appliedTags?: string[]; appliedColumn?: string; appliedCover?: string; visibility?: string;
  coverPath?: string; coverApplied?: boolean; coverUrl?: string;
}
