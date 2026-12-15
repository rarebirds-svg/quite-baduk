// 프로 기보 기사명·기전명을 한국어로 표기하기 위한 단방향(영문→한글) 참조 맵과 헬퍼.
import type { Locale } from "@/lib/i18n";

// 영문 기사명 → 한글. (korean-copy-qa 검증. 불확실 항목은 누락→영문 폴백.)
export const PLAYER_KO: Record<string, string> = {
  // AI
  AlphaGo: "알파고",
  Alphago: "알파고",
  Master: "마스터",

  // 한국 기사
  "An Kukhyun": "안국현",
  "An Sungjoon": "안성준",
  "An Sungjun": "안성준",
  "Byun Sangil": "변상일",
  "Cho Hanseung": "조한승",
  "Cho Hunhyun": "조훈현",
  "Choi Cheolhan": "최철한",
  "Choi Jeong": "최정",
  "Choi Myeonghun": "최명훈",
  "Han Sanghun": "한상훈",
  "Heo Yeongho": "허영호",
  "Kang Dongyun": "강동윤",
  "Han Seungjoo": "한승주",
  "Kim Chaeyoung": "김채영",
  "Kim Eunji": "김은지",
  "Kim Jiseok": "김지석",
  "Kim Junghyun": "김정현",
  "Kim Myeonghoon": "김명훈",
  "Lee Changho": "이창호",
  "Lee Changseok": "이창석",
  "Lee Donghun": "이동훈",
  "Lee Jihyun": "이지현",
  "Lee Sedol": "이세돌",
  "Mok Jinseok": "목진석",
  "Oh Yujin": "오유진",
  "Park Cheongsang": "박정상",
  "Park Geonho": "박건호",
  "Park Junghwan": "박정환",
  "Park Minkyu": "박민규",
  "Park Yeonghun": "박영훈",
  "Seo Bongsoo": "서봉수",
  "Seol Hyunjun": "설현준",
  "Shin Jinseo": "신진서",
  "Shin Minjun": "신민준",
  "Song Taekon": "송태곤",
  "Won Seongjin": "원성진",
  "Yoo Changhyuk": "유창혁",

  // 중국 기사
  "Chang Hao": "창하오",
  "Chen Yaoye": "천야오예",
  "Dang Yifei": "당이페이",
  "Ding Hao": "딩하오",
  "Fan Hui": "판후이",
  "Fan Tingyu": "판팅위",
  "Fan Yunruo": "판윈뤄",
  "Gu Li": "구리",
  "Gu Zihao": "구쯔하오",
  "Huang Yunsong": "황윈쑹",
  "Jiang Weijie": "장웨이제",
  "Ke Jie": "커제",
  "Kong Jie": "쿵제",
  "Lai Junfu": "라이쥔푸",
  "Li Qincheng": "리친청",
  "Li Weiqing": "리웨이칭",
  "Li Xuanhao": "리쉬안하오",
  "Lian Xiao": "롄샤오",
  "Liao Yuanhe": "랴오위안허",
  "Luo Xihe": "뤄시허",
  "Ma Xiaochun": "마샤오춘",
  "Meng Tailing": "멍타이링",
  "Mi Yuting": "미위팅",
  "Nie Weiping": "녜웨이핑",
  "Shi Yue": "스웨",
  "Tan Xiao": "탄샤오",
  "Tang Weixing": "탕웨이싱",
  "Tong Mengcheng": "퉁멍청",
  "Tu Xiaoyu": "투샤오위",
  "Tuo Jiaxi": "퉈자시",
  "Wang Xi": "왕시",
  "Wang Xinghao": "왕싱하오",
  "Xie Erhao": "셰얼하오",
  "Xie He": "셰허",
  "Xie Ke": "셰커",
  "Xu Haohong": "쉬하오훙",
  "Xu Jiayang": "쉬자양",
  "Yang Dingxin": "양딩신",
  "Yang Kaiwen": "양카이원",
  "Yu Bin": "위빈",
  "Yu Zhiying": "위즈잉",
  "Zhao Chenyu": "자오천위",
  "Zhou Junxun": "저우쥔쉰",
  "Zhou Ruiyang": "저우루이양",

  // 일본 기사
  "Cho Chikun": "조치훈",
  "Cho U": "조우",
  "Fujii Koki": "후지이 고키",
  "Fujisawa Rina": "후지사와 리나",
  "Fujisawa Shuko": "후지사와 슈코",
  "Fukuoka Kotaro": "후쿠오카 고타로",
  "Goto Hajimu": "고토 하지무",
  "Hane Naoki": "하네 나오키",
  "Hikosaka Naoto": "히코사카 나오토",
  "Honinbo Dosaku": "혼인보 도사쿠",
  "Honinbo Jowa": "혼인보 조와",
  "Honinbo Shusaku": "혼인보 슈사쿠",
  "Honinbo Shuwa": "혼인보 슈와",
  "Ichiriki Ryo": "이치리키 료",
  "Imamura Toshiya": "이마무라 도시야",
  "Ishida Yoshio": "이시다 요시오",
  "Iyama Yuta": "이야마 유타",
  "Kajiwara Takeo": "가지와라 다케오",
  "Kato Masao": "가토 마사오",
  "Kobayashi Izumi": "고바야시 이즈미",
  "Kobayashi Koichi": "고바야시 고이치",
  "Kobayashi Satoru": "고바야시 사토루",
  "Kono Rin": "고노 린",
  "Koyama Terumi": "고야마 데루미",
  "Kudo Norio": "구도 노리오",
  "Miura Taro": "미우라 다로",
  "Murakawa Daisuke": "무라카와 다이스케",
  "Nakamura Sumire": "나카무라 스미레",
  "Nyu Eiko": "뉴 에이코",
  "Osawa Narumi": "오사와 나루미",
  "Otake Hideo": "오타케 히데오",
  "Otake Yu": "오타케 유",
  "Rin Kaiho": "린 카이호",
  "Sada Atsushi": "사다 아쓰시",
  "Sakai Hideyuki": "사카이 히데유키",
  "Sakai Yuki": "사카이 유키",
  "Shibano Toramaru": "시바노 도라마루",
  "Shida Tatsuya": "시다 다쓰야",
  "Takao Shinji": "다카오 신지",
  "Takemiya Masaki": "다케미야 마사키",
  "Ueno Asami": "우에노 아사미",
  "Xie Yimin": "셰 이민",
  "Yamada Kimio": "야마다 기미오",
  "Yamashita Keigo": "야마시타 게이고",
  "Yanagihara Saki": "야나기하라 사키",
  "Yoda Norimoto": "요다 노리모토",
  "Yuki Satoshi": "유키 사토시",
};

// 영문 기전 base → 한글.
export const TOURNAMENT_KO: Record<string, string> = {
  "Chunlan Cup": "춘란배",
  "Fujitsu Cup": "후지쯔배",
  "Ing Cup": "응씨배",
  "LG Cup": "LG배",
  "Samsung Cup": "삼성화재배",
  "Toyota Cup": "도요타배",
  "Nongshim Cup": "농심신라면배",
  "Lanke Cup": "란커배",
  "Mlily Cup": "몽백합배",
  "Bailing Cup": "백령배",
  "Nanyang Cup": "난양배",
  "Myeongin": "명인전",
  "GS Caltex Cup": "GS칼텍스배",
  "KBS Cup": "KBS바둑왕전",
  "ACOM Cup": "ACOM배",
  "Agon-Kiriyama Cup": "아곤·기리야마배",
  "Aizu Cup": "아이즈배",
  "Hiroshima-Aluminum Cup": "히로시마 알루미늄배",
  "Shinjin-O": "일본 신인왕전",
  "Teikei Legend Cup": "테이케이 레전드배",
  "Teikei Shunei Cup": "테이케이 슌에이배",
  "Teikei Woman's Legend Cup": "테이케이 여자 레전드배",
  "Tengen": "일본 천원전",
  "Castle Game": "어성기",
  "Teaching game": "지도기",
  "10-game match": "10번기",
  "20-game match": "20번기",
  "30-game match": "30번기",
  "AlphaGo selfplay": "알파고 자가대국",
  "AlphaGo test": "알파고 테스트 대국",
  "Future of Go Summit": "바둑의 미래 서밋",
  "Google DeepMind Challenge Match": "구글 딥마인드 챌린지 매치",
  "All-Japan Hayago Championship": "전일본 속기 선수권",
  "Hikaru no Go chapter 70": "히카루의 바둑 70화",
  "Mission from Ryukyu Islands": "류큐 사절 대국",
};

/**
 * UTF-8 바이트를 ISO-8859-1로 잘못 읽어 깨진 문자열('ç¦\u008fäº\u0095…')을 되돌린다.
 * 백엔드 scripts/repair_pro_mojibake.py가 DB를 고치기 전에도 화면에는 바르게 보이도록 하는
 * 표시 단계 안전망이다. 깨짐이 아니면(라틴-1 범위 밖 글자가 있거나 UTF-8로 읽히지 않으면) 원문 그대로.
 */
export function repairMojibake(text: string): string {
  if (!/[\u0080-\u00ff]/.test(text) || /[^\u0000-\u00ff]/.test(text)) return text;
  const bytes = Uint8Array.from(text, (ch) => ch.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return text;
  }
}

// 이름 없이 색만 적힌 옛 기보(흑/백) — 영어판에서는 영어 색 이름으로.
const COLOR_PLACEHOLDER_EN: Record<string, string> = { 흑: "Black", 백: "White" };

export function localizePlayer(name: string, locale: Locale): string {
  const fixed = repairMojibake(name);
  if (locale === "ko") return PLAYER_KO[fixed] ?? fixed;
  return COLOR_PLACEHOLDER_EN[fixed] ?? fixed;
}

// 단 대신 보유 타이틀만 적힌 기록("Honinbo", "Meijin/Gosei")용 — 일본 7대 타이틀.
const TITLE_KO: Record<string, string> = {
  Gosei: "고세이",
  Honinbo: "본인방",
  Judan: "십단",
  Kisei: "기성",
  Meijin: "명인",
  Oza: "왕좌",
  Tengen: "천원",
};

export function localizeRank(rank: string | null, locale: Locale): string {
  if (!rank) return "";
  if (locale !== "ko") return rank;
  const m = /^\s*(\d+)\s*[pdPD]\b/.exec(rank);
  if (m) return `${m[1]}단`;
  // 전부 아는 타이틀일 때만 바꾼다 — 하나라도 낯설면 원문 그대로 둔다.
  const titles = rank.trim().split(/\s*[/,]\s*/);
  if (titles.every((t) => t in TITLE_KO)) return titles.map((t) => TITLE_KO[t]).join("·");
  return rank;
}
