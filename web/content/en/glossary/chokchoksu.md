---
slug: chokchoksu
kind: glossary
title: Connect-and-die
seoTitle: Connect-and-die (oiotoshi) in Go — inkbaduk
related: [dansu, chuk, sahwal]
created_at: 2026-12-08
draft_by: hand
---

Connect-and-die (chokchoksu in Korean, oiotoshi in Japanese) puts stones in [atari](/glossary/dansu), and when the opponent connects, the connected group is still in atari, so you end up capturing all of it. It is also called a chain of ataris. The key is that connecting does not add liberties; it just ties more stones into one group that gets captured together.

For it to work, connecting must not create a new liberty. The point where they connect must already be surrounded by your stones, and after connecting only one liberty may remain, so the next atari comes at once. If connecting gives two or more liberties, it is just an ordinary atari and the stones escape.

It looks like a [ladder](/glossary/chuk) but works differently. A ladder chases stones in a zig-zag line and fails if a "ladder breaker" stone sits in the path. Connect-and-die instead captures more stones the more they connect, and does not depend much on the surrounding position. Beginners tend to connect a stone in atari by reflex; counting whether connecting really adds liberties is the quickest way to avoid this trap. The attacker should also read one move further, to the shape after the connection, before giving the first atari.
