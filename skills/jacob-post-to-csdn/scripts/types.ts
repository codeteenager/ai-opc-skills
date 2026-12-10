export type PostMode = "draft";
export interface AuthFileRef { kind: "cookie" | "storage-state"; path: string }
export interface SkillConfig {
  defaultTimeoutMs?: number; defaultTags?: string[];
  defaultCategories?: string[]; defaultOriginalFlag?: boolean;
}
export interface PostCliOptions {
  filePath: string; title?: string; tags?: string[];
  summary?: string; category?: string; original?: boolean; coverPath?: string;
  cookiePath?: string; statePath?: string; headless: boolean; timeoutMs: number;
  dryRun: boolean; outputPath?: string; loginTimeoutMs?: number; qrOutputPath?: string;
}
export interface ArticleInput {
  filePath: string; body: string; frontmatter: Record<string, unknown>;
  title: string; tags: string[];
  summary?: string; category?: string; original?: boolean; coverPath?: string;
}
export interface PublishRequest {
  article: ArticleInput; authFile?: AuthFileRef; headless: boolean; timeoutMs: number;
  loginTimeoutMs?: number; qrOutputPath?: string;
}
export interface DraftVerification {
  checkedInFreshSession: boolean; titleMatches: boolean; bodyMatches: boolean;
  saveResponseObserved: boolean; imageCount: number; localImageCount: number;
}
export interface PublishResult {
  mode: PostMode; title: string; success: boolean;
  editorUrl?: string; articleId?: string; articleUrl?: string;
  message?: string; warnings?: string[]; appliedTags?: string[]; verification?: DraftVerification;
}
