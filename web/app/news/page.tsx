// 주요 뉴스 — 홈 속보로 게시했던 바둑 소식을 모아 보여 준다. 본문은 클라이언트 조각이 로케일에 맞춰 렌더.
import type { Metadata } from "next";
import { alternatesFor, pick } from "@/lib/i18n/server";
import { getNewsArchive } from "@/lib/newsHook";
import { NewsArchive } from "@/components/editorial/NewsArchive";

export function generateMetadata(): Metadata {
  return {
    title: { absolute: pick({ ko: "주요 바둑 뉴스 — inkbaduk", en: "Go news highlights — inkbaduk" }) },
    description: pick({
      ko: "잉크바둑이 매주 고른 바둑계 주요 소식 모음. 세계대회 결과와 프로기사 기록을 짧게 정리했습니다.",
      en: "Weekly Go (Baduk) news highlights picked by Inkbaduk: world championship results and pro milestones in brief.",
    }),
    alternates: alternatesFor("/news"),
  };
}

// 웹 배포는 매 요청 동적 렌더(주간 잡이 파일을 갱신하면 재빌드 없이 바로 반영) —
// 앱 셸(BUILD_TARGET=app) 정적 export는 빌드 시점 목록을 담는다.
export const dynamic = process.env.BUILD_TARGET === "app" ? "force-static" : "force-dynamic";

export default function NewsPage() {
  return <NewsArchive items={getNewsArchive()} />;
}
