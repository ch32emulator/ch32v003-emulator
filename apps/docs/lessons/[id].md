---
layout: page
title: Lesson
sidebar: false
aside: false
---

<div class="lesson-page">

# {{ $params.title }}

{{ $params.summary }}

<LiveEmulator :lesson="$params.id" guided />

[All lessons](/lessons/)

</div>

<style>
.lesson-page { max-width: 1180px; margin: 0 auto; padding: 32px 24px 64px; }
</style>
