---
name: resume
description: "Resume the pipeline"
user_invocable: true
---

Resume the conductor pipeline after pause.

## Action
1. Call `conductor_get_pipeline_status()` first
2. If already running, inform user
3. Otherwise call `conductor_request_resume()`

## Response
- "Pipeline resumed."
- "Already running." (if applicable)
