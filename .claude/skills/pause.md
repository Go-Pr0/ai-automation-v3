---
name: pause
description: "Pause the pipeline"
user_invocable: true
---

Soft pause the conductor pipeline.

## Usage
- `/pause` — Pause with default reason
- `/pause fixing auth` — Pause with reason

## Action
1. Call `conductor_get_pipeline_status()` first
2. If already paused/pausing, inform user
3. Otherwise call `conductor_request_pause(reason)`

## Response
- "Pause requested. Wait for SAFE_TO_PROCEED."
- "Already paused." (if applicable)
