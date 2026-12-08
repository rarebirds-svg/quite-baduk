---
slug: hwallo
kind: glossary
title: Liberty
seoTitle: What is a liberty in Go? — inkbaduk
related: [dansu, jachung]
created_at: 2026-12-08
draft_by: hand
---

A liberty (hwallo in Korean) is an empty point directly next to a stone. The Korean name means "path to live." Only points connected horizontally or vertically count; diagonal points are not liberties. A stone in the middle of the board has four liberties, on the edge three, and in the corner two.

When all of a stone's liberties are filled by opponent stones, it is captured and removed. Stones of the same color connected horizontally or vertically form one group and share their liberties. That is why connected stones tend to be strong and scattered stones weak.

A group with only one liberty left is in [atari](/glossary/dansu); its owner must decide whether to run and gain liberties or give it up. A stone placed where it would have no liberties at all is a [suicide move](/glossary/chaksu-geumji) and normally can't be played, unless that move captures opponent stones and so gains liberties.
