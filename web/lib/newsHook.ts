// 홈 랜딩 속보 훅 데이터를 web/content/news-hook.json에서 읽는 서버 전용 로더.
import fs from "node:fs";
import path from "node:path";

const NEWS_HOOK_PATH = path.join(process.cwd(), "content", "news-hook.json");

export interface NewsHookData {
  updated_at: string;
  source_url: string;
  body_ko: string;
  body_en: string;
  guide_ko: string;
  guide_en: string;
}

export function getNewsHook(): NewsHookData | null {
  if (!fs.existsSync(NEWS_HOOK_PATH)) return null;
  const raw = fs.readFileSync(NEWS_HOOK_PATH, "utf-8");
  try {
    return JSON.parse(raw) as NewsHookData;
  } catch {
    return null;
  }
}

// ── 주요 뉴스 아카이브 ──────────────────────────────────────────────
// 홈 속보 훅으로 게시했던 소식을 web/content/news-archive.json에 쌓아 /news에서 보여 준다.
// 주간 속보 잡이 새 소식을 게시할 때 이 파일 맨 앞에도 같은 항목을 넣는다.
const NEWS_ARCHIVE_PATH = path.join(process.cwd(), "content", "news-archive.json");

export interface NewsArchiveItem {
  updated_at: string;
  source_url: string;
  /** 제목은 없을 수 있다 — 없으면 화면은 본문만 보여 준다. */
  title_ko?: string;
  title_en?: string;
  body_ko: string;
  body_en: string;
}

function isArchiveItem(v: unknown): v is NewsArchiveItem {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.updated_at === "string" &&
    typeof o.source_url === "string" &&
    typeof o.body_ko === "string" &&
    typeof o.body_en === "string"
  );
}

/**
 * 지난 속보 목록(최신순). 아카이브 파일이 없거나 깨져도 빈 목록으로 버틴다.
 * 지금 홈에 걸린 속보가 아카이브에 아직 없으면(잡이 아카이브 갱신을 빠뜨린 경우) 맨 앞에 합친다.
 */
export function getNewsArchive(): NewsArchiveItem[] {
  let items: NewsArchiveItem[] = [];
  if (fs.existsSync(NEWS_ARCHIVE_PATH)) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(NEWS_ARCHIVE_PATH, "utf-8"));
      if (Array.isArray(parsed)) items = parsed.filter(isArchiveItem);
    } catch {
      items = [];
    }
  }
  const current = getNewsHook();
  if (current && isArchiveItem(current) && !items.some((i) => i.source_url === current.source_url)) {
    items = [current, ...items];
  }
  // 같은 출처가 두 번 들어와도 한 번만 — 먼저 나온(위쪽) 항목을 남긴다.
  const seen = new Set<string>();
  const unique = items.filter((i) => (seen.has(i.source_url) ? false : (seen.add(i.source_url), true)));
  return unique.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}
