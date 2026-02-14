---
name: task
description: "Submit a new task"
user_invocable: true
---

Submit a new task to the conductor.

## Usage
- `/task` — Ask for description
- `/task add authentication` — Submit immediately

## Action
1. If no description, ask: "What task?"
2. Check roadmap: `conductor_get_roadmap()`
3. No roadmap → `conductor_start_project_planner(task)`
4. Has roadmap → `conductor_forward_task(task)`

## Response
- "Starting project planner..." (no roadmap)
- "Task forwarded to meta." (has roadmap)
