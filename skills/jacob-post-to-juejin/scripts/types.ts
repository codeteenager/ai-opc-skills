export type PostMode = "draft";
export interface AuthFileRef { kind: "cookie" | "storage-state"; path: string }
export interface SkillConfig {
  defaultTimeoutMs?: number; defaultTags?: string[]; defaultColumn?: string;
  defaultVisibility?: string;
}
export interface PostCliOptions {
  filePath: string; title?: string; tags?: string[]; column?: string; visibility?: string;
  coverPath?: string;
  cookiePath?: string; statePath?: string; headless: boolean; timeoutMs: number;
  dryRun: boolean; outputPath?: string; loginTimeoutMs?: number; qrOutputPath?: string;
}
export interface ArticleInput {
  filePath: string; content: string; body: string; frontmatter: Record<string, unknown>;
  title: string; tags: string[]; column?: string; visibility?: string;
  cover?: string; coverPath?: string;
}
export interface DraftVerification {
  checkedInFreshSession: boolean; titleMatches: boolean; bodyMatches: boolean;
  saveResponseObserved: boolean; imageCount: number; localImageCount: number;
}
export interface PublishResult {
  mode: PostMode; title: string; success: boolean;
  editorUrl?: string; articleId?: string; articleUrl?: string;
  message?: string; warnings?: string[]; appliedTags?: string[];
  verification?: DraftVerification;
}
