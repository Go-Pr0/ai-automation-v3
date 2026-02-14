---
name: status
description: "Show orchestrator status"
user_invocable: true
---

Show current conductor status.

## Action
1. Call `conductor_get_status()`
2. Call `conductor_get_roadmap(scope: "current")`

## Response Format
```
Pipeline: running/paused
Sessions: N running
Roadmap: X/Y complete
Current: Mega-task N - Title
```
