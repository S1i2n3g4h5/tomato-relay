"""Optional Python OpenAI SDK integration check. Install openai in your own environment first."""
import json
import os
import urllib.request

from openai import OpenAI

base = os.environ.get("TOMATO_URL", "http://127.0.0.1:8080").rstrip("/")
key = os.environ.get("TOMATO_TEAM_KEY")
if not key:
    request = urllib.request.Request(base + "/api/eval/team", b"{}", {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=15) as response:
        key = json.load(response)["api_key"]

client = OpenAI(base_url=base + "/v1", api_key=key, max_retries=0)
models = client.models.list().data
assert len(models) >= 2
for item in models:
    request = {
        "model": item.id,
        "messages": [{"role": "user", "content": "Find order T103."}],
        "stream": True,
        "stream_options": {"include_usage": True},
        "tools": [{
            "type": "function",
            "function": {
                "name": "lookup_order",
                "description": "Find an order by ID",
                "parameters": {
                    "type": "object",
                    "properties": {"order_id": {"type": "string"}},
                    "required": ["order_id"]
                }
            }
        }],
        "tool_choice": {"type": "function", "function": {"name": "lookup_order"}}
    }
    events = list(client.chat.completions.create(**request))
    assert events[-1].usage.total_tokens > 0
    pieces = [tool.function for event in events if event.choices for tool in event.choices[0].delta.tool_calls or []]
    assert "".join(f.name or "" for f in pieces) == "lookup_order"
    assert json.loads("".join(f.arguments or "" for f in pieces))["order_id"] == "T103"
    del request["stream_options"]
    request["stream"] = False
    reply = client.chat.completions.create(**request)
    assert reply.model == item.id
    assert reply.choices[0].message.tool_calls[0].function.name == "lookup_order"
    print("PASS", item.id, reply.usage.total_tokens, "tokens")

reply = client.chat.completions.create(
    model="auto", messages=[{"role": "user", "content": "Hello"}],
    extra_headers={"X-Tomato-Chaos":"fail-provider=groq"}
)
assert reply.model == models[1].id
print("PASS forced fallback", reply.model)
