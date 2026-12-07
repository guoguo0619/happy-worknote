import urllib.request, json

URL = "http://127.0.0.1:47832/mcp"
TOKEN = "da6c4776db514deaf0f1476ab47bf0a7b46551f0896be9cb"

def call(name, args, _id):
    payload = json.dumps({"jsonrpc": "2.0", "id": _id, "method": "tools/call",
                          "params": {"name": name, "arguments": args}}, ensure_ascii=False)
    req = urllib.request.Request(URL, data=payload.encode("utf-8"), method="POST", headers={
        "Authorization": "Bearer " + TOKEN,
        "Content-Type": "application/json; charset=utf-8",
        "Accept": "application/json, text/event-stream",
    })
    raw = urllib.request.urlopen(req, timeout=10).read()
    for line in raw.decode("utf-8").splitlines():
        if line.startswith("data:"):
            return json.loads(line[5:].strip())

# 1) add a UTF-8 Chinese title task
r1 = call("add_task", {"title": "【MCP链路测试2】中文验证", "date": "2026-12-04",
                       "priority": "low", "description": "验证UTF-8写入，稍后删除"}, 7)
text1 = r1["result"]["content"][0]["text"]
added = json.loads(text1)["added"]
print("ADDED title repr:", repr(added["title"]))
print("ADDED desc  repr:", repr(added["description"]))
tid = added["id"]

# 2) read it back via list_tasks
r2 = call("list_tasks", {"date": "2026-12-04"}, 8)
tasks = json.loads(r2["result"]["content"][0]["text"])
mine = [t for t in tasks.get("tasks", tasks) if isinstance(t, dict) and t.get("id") == tid]
print("READBACK:", repr(mine[0]["title"]) if mine else "NOT FOUND in list_tasks!")

# 3) delete it
r3 = call("delete_task", {"taskId": tid}, 9)
print("DELETED ok:", "deleted" in r3["result"]["content"][0]["text"])
