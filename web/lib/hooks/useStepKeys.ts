"use client";
// 기보를 넘겨 보는 화면(관전·프로 기보·복기) 공용 키보드 조작.
// ← → 한 수 이동, Home/End 처음·끝. 입력 요소에 포커스가 있을 때는 그 요소의
// 기본 동작(슬라이더의 화살표 이동 등)을 건드리지 않는다.
import { useEffect, useRef } from "react";

export interface StepKeyHandlers {
  onPrev: () => void;
  onNext: () => void;
  onFirst: () => void;
  onLast: () => void;
}

export function useStepKeys(handlers: StepKeyHandlers, enabled = true): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      const h = ref.current;
      if (e.key === "ArrowLeft") h.onPrev();
      else if (e.key === "ArrowRight") h.onNext();
      else if (e.key === "Home") h.onFirst();
      else if (e.key === "End") h.onLast();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
