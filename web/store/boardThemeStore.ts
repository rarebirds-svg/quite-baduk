"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type BoardTheme = "paper" | "wood" | "slate" | "kaya";
export type BoardSurface = "flat" | "wood";
export type BoardStoneStyle = "flat" | "lithic";

export interface BoardThemeMeta {
  bg: string;
  lineInk: string;
  starInk: string;
  labelInk: string;
  surface: BoardSurface;
  stoneStyle: BoardStoneStyle;
  shadow: boolean;
}

export const BOARD_THEMES: Record<BoardTheme, BoardThemeMeta> = {
  paper: {
    bg: "rgb(234 224 196)",
    lineInk: "rgb(48 44 36)",
    starInk: "rgb(48 44 36)",
    labelInk: "rgb(128 118 96)",
    surface: "flat",
    stoneStyle: "flat",
    shadow: false,
  },
  wood: {
    bg: "rgb(216 180 120)",
    lineInk: "rgb(40 28 18)",
    starInk: "rgb(40 28 18)",
    labelInk: "rgb(82 62 40)",
    surface: "wood",
    stoneStyle: "lithic",
    shadow: true,
  },
  kaya: {
    bg: "rgb(224 174 105)",
    lineInk: "rgb(44 28 14)",
    starInk: "rgb(44 28 14)",
    labelInk: "rgb(92 62 32)",
    surface: "wood",
    stoneStyle: "lithic",
    shadow: true,
  },
  slate: {
    bg: "rgb(72 82 92)",
    lineInk: "rgb(222 228 235)",
    starInk: "rgb(222 228 235)",
    labelInk: "rgb(176 186 196)",
    surface: "flat",
    stoneStyle: "lithic",
    shadow: true,
  },
};

// 다크 모드에서 기본(paper) 판 대신 쓰는 팔레트 — 밝은 크림색 판이 어두운 화면
// 한가운데서 눈부시지 않도록 채도와 밝기를 낮춘 나무색. 사용자가 고르는 테마가
// 아니라 paper의 야간 변형이라 BOARD_THEMES에는 넣지 않는다.
export const PAPER_NIGHT: BoardThemeMeta = {
  bg: "rgb(176 164 136)",
  lineInk: "rgb(40 38 32)",
  starInk: "rgb(40 38 32)",
  labelInk: "rgb(84 78 62)",
  surface: "flat",
  stoneStyle: "flat",
  shadow: false,
};

interface S {
  theme: BoardTheme;
  setTheme: (t: BoardTheme) => void;
}

export const useBoardTheme = create<S>()(
  persist(
    (set) => ({
      theme: "paper",
      setTheme: (t) => set({ theme: t }),
    }),
    { name: "board_theme" }
  )
);
