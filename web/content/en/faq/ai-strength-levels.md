---
slug: ai-strength-levels
kind: faq
title: How is the AI's strength set?
seoTitle: How strong is the Go AI? Difficulty levels explained — inkbaduk FAQ
created_at: 2026-12-08
draft_by: hand
---

The AI's strength is the rank you pick on the screen when you start a game. Choose any level, from kyu to dan, and KataGo's Human-SL model plays the natural moves a person of that rank would play. It doesn't just play weakly; it has learned to imitate the style and typical choices of players at that level.

Strength is also tuned by search: how many continuations the AI reads before choosing a move. Higher dan levels read more, so they are stronger but take longer per move. On our CPU server, replies at high levels can be a little slow.

Standard KataGo only looks for the winning move, while Human-SL learned from human games and shows a human flow. Pick an opponent at your level and practice feels like playing a person of similar strength.
