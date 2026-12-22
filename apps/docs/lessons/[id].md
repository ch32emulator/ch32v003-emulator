---
layout: page
title: Lesson
sidebar: false
aside: false
---

<div class="lesson-page">

<p class="crumbs"><a href="./">Lessons</a> ›</p>

<h1 class="lesson-title">{{ $params.title }}</h1>

<p class="lesson-summary">{{ $params.summary }}</p>

<UnmeasuredNote :lesson="$params.id" />

<p class="lesson-how">The steps are in the <strong>Lessons</strong> panel in the corner, as in the application. Do a step yourself and the lesson notices; <em>Show me</em> lights up the button or panel a step is about, <em>Do it for me</em> does it.</p>

<LiveEmulator :lesson="$params.id" guided />

</div>

<style>
.lesson-page { max-width: 1360px; margin: 0 auto; padding: 24px 24px 64px; }
.lesson-page .crumbs { margin: 0; color: var(--vp-c-text-2); font-size: 14px; }
.lesson-page .crumbs a { color: var(--vp-c-brand-1); }
.lesson-page .lesson-title { font-size: 30px; font-weight: 600; line-height: 1.3; margin: 4px 0 6px; }
.lesson-page .lesson-summary { font-size: 17px; margin: 0 0 6px; }
.lesson-page .lesson-how { color: var(--vp-c-text-2); margin: 0 0 12px; max-width: 900px; }
</style>
