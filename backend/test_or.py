import os
import httpx

api_key = os.getenv("OPENROUTER_API_KEY", "")
print("Using Key:", f"{api_key[:5]}...{api_key[-5:]}" if api_key else "None")

headers = {
    "Authorization": f"Bearer {api_key}",
    "Content-Type": "application/json",
}

print("Testing anthropic/claude-3.5-sonnet...")
try:
    resp2 = httpx.post(
        "https://openrouter.ai/api/v1/chat/completions",
        json={"model": "anthropic/claude-3.5-sonnet", "messages": [{"role": "user", "content": "hi"}]},
        headers=headers
    )
    print(resp2.status_code, resp2.text)
except Exception as e:
    print(e)
