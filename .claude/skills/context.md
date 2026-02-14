---
name: context
description: "Pass context to meta"
user_invocable: true
---

Pass context information to the meta orchestrator.

## Usage
- `/context` — Ask for message
- `/context use PostgreSQL` — Send immediately

## Action
1. If no message, ask: "What context?"
2. Call `conductor_forward_context(message)`

## Response
"Context forwarded to meta."
