// 바둑판이 화면 높이 안에 조작부와 함께 들어오도록 하는 최대 크기(CSS 길이식).
// 빼는 값은 판 위아래에 놓이는 요소(상단 메뉴·대국자 표시·여백)의 높이다.
// 아주 낮은 창에서도 판이 지나치게 작아지지 않도록 280px 하한을 둔다.
export const PLAY_BOARD_MAX = "max(280px, min(calc(100dvh - 16rem), 90vw, 900px))";
export const WATCH_BOARD_MAX = "max(280px, min(calc(100dvh - 13rem), 90vw, 900px))";
// 프로 기보·복기처럼 판 위에 제목과 설명이 더 놓이는 화면용.
export const VIEWER_BOARD_MAX = "max(280px, min(calc(100dvh - 20rem), 90vw, 900px))";
