---
name: OpenRouter LLM Pipeline Working
description: The LLM analysis pipeline with OpenRouter is fully functional using qwen/qwen3.6-plus:free model
type: project
---

LLM Pipeline Status: 2026-04-05

The document analysis pipeline is fully working with OpenRouter API.

**Flow:**
1. Upload .txt or .pdf → extract text
2. Create sections in DB
3. Send each section to OpenRouter LLM → extract: heading, summary, key_ideas, tags
4. Save ideas with embeddings
5. Return result

**Model:** qwen/qwen3.6-plus:free
**Key location:** backend/.env (OPENROUTER_API_KEY) - DO NOT commit this
**Fallback:** If API key invalid or unavailable, uses simple fallback (first sentence as idea)

**Why:** User provided real API key to test LLM integration
**How to apply:** Any new document upload triggers full LLM analysis automatically