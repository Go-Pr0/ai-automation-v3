---
name: roadmap
description: "View roadmap"
user_invocable: true
---

View the conductor roadmap.

## Usage
- `/roadmap` — Current task
- `/roadmap full` — All tasks
- `/roadmap history` — Completed tasks

## Action
Call `conductor_get_roadmap(scope)` with parsed scope (default: "current")
