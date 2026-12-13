"use client";
// 현재 경로의 화면 틀 모드(대국 집중·관전 보기·기본)와 메뉴 위치.
import { usePathname } from "next/navigation";
import { activeSection, chromeMode, type ChromeMode, type NavSection } from "@/lib/nav";

export function useChromeMode(): { mode: ChromeMode; section: NavSection | null } {
  const pathname = usePathname() ?? "/";
  return { mode: chromeMode(pathname), section: activeSection(pathname) };
}
