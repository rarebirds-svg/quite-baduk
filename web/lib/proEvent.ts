// 프로 기보 EV(기전)·RO(국수)를 로케일별 표기 문자열로 조립한다.
import { repairMojibake } from "@/lib/proLocale";
import { translate, type Locale } from "@/lib/i18n/translate";
import { TOURNAMENT_KO } from "@/lib/proLocale";

type StageKind = "final" | "prelim" | "semifinal" | "quarterfinal" | "roundOf";

interface ParsedEvent {
  editionNum?: number;
  base: string;
  baseKo?: string;
  stage?: StageKind;
  // stage가 "roundOf"일 때 몇 강인지(16, 32 …).
  roundSize?: number;
}

// 국(판) 번호가 있어도 결승 시리즈가 아닌 연승전·리그형 기전.
const NO_IMPLIED_FINAL = new Set(["Nongshim Cup"]);

// "10th Chunlan Cup Final" / "31st Samsung Cup Semifinal" / "Castle Game" /
// "Ing Cup, Korean preliminary" 등을 분해.
function parseEvent(event: string): ParsedEvent {
  let rest = event.trim();
  // 선행 서수
  let editionNum: number | undefined;
  const ord = /^(\d+)(?:st|nd|rd|th)\s+/i.exec(rest);
  if (ord) {
    editionNum = Number(ord[1]);
    rest = rest.slice(ord[0].length);
  }
  // 단계 분리
  let stage: StageKind | undefined;
  let roundSize: number | undefined;
  const prelim = /,\s*[^,]*prelim[^,]*$/i.exec(rest);
  const semi = /\s+Semi-?finals?\b.*$/i.exec(rest);
  const quarter = /\s+Quarter-?finals?\b.*$/i.exec(rest);
  const roundOf = /\s+Round of (\d+)\b.*$/i.exec(rest);
  if (prelim) {
    stage = "prelim";
    rest = rest.slice(0, prelim.index);
  } else if (semi) {
    stage = "semifinal";
    rest = rest.slice(0, semi.index);
  } else if (quarter) {
    stage = "quarterfinal";
    rest = rest.slice(0, quarter.index);
  } else if (roundOf) {
    stage = "roundOf";
    roundSize = Number(roundOf[1]);
    rest = rest.slice(0, roundOf.index);
  } else if (/\s+Final\b/i.test(rest)) {
    stage = "final";
    rest = rest.replace(/\s+Final\b.*$/i, "");
  } else {
    rest = rest.replace(/\s+Title\b.*$/i, "");
  }
  const base = rest.trim();
  return { editionNum, base, baseKo: TOURNAMENT_KO[base], stage, roundSize };
}

// RO 원문에서 후행 정수(국수)를 뽑는다. "Final 2" → 2, "Final" → undefined.
function parseGameNo(round: string | null): number | undefined {
  if (!round) return undefined;
  const m = /(\d+)\s*$/.exec(round.trim());
  return m ? Number(m[1]) : undefined;
}

export function formatProEvent(
  event: string | null,
  round: string | null,
  locale: Locale,
): string {
  if (!event) return "";
  event = repairMojibake(event);
  const { editionNum, base, baseKo, stage, roundSize } = parseEvent(event);
  const gameNo = parseGameNo(round);

  // 미매핑 기전 — 원문 + 국수만 로케일 접미.
  if (locale !== "ko" || !baseKo) {
    if (gameNo === undefined) return event;
    return locale === "ko"
      ? `${event} ${translate(locale, "spectate.proGameNo", { n: gameNo })}`
      : `${event} · ${translate(locale, "spectate.proGameNo", { n: gameNo })}`;
  }

  // ko & 매핑 — 조립. 국수가 있으면 결승 시리즈 함의 → stage 보강(연승전은 제외).
  const stageKey =
    stage ?? (gameNo !== undefined && !NO_IMPLIED_FINAL.has(base) ? "final" : undefined);
  const parts = [
    editionNum !== undefined ? translate(locale, "spectate.proEdition", { n: editionNum }) : null,
    baseKo,
    stageKey ? translate(locale, `spectate.proStage.${stageKey}`, { n: roundSize ?? 0 }) : null,
    gameNo !== undefined ? translate(locale, "spectate.proGameNo", { n: gameNo }) : null,
  ].filter(Boolean);
  return parts.join(" ");
}
