import urllib.request, json, datetime, os

cfg = json.load(open(os.path.expanduser("~/.note-mcp.json"), encoding="utf-8"))
URL = cfg["endpoint"]
TOKEN = cfg["token"]
TODAY = datetime.date.today().isoformat()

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

r0 = call("get_stats", {}, 0)
print("STATS ok:", json.loads(r0["result"]["content"][0]["text"])["today"])

r1 = call("add_task", {"title": "【UI改版回归测试】中文验证", "date": TODAY,
                       "priority": "low", "description": "验证写链路，稍后删除"}, 1)
added = json.loads(r1["result"]["content"][0]["text"])["added"]
print("ADDED:", repr(added["title"]), added["targetDate"])
tid = added["id"]

r2 = call("list_tasks", {"date": TODAY}, 2)
tasks = json.loads(r2["result"]["content"][0]["text"])
lst = tasks.get("tasks", tasks) if isinstance(tasks, dict) else tasks
mine = [t for t in lst if isinstance(t, dict) and t.get("id") == tid]
print("READBACK:", repr(mine[0]["title"]) if mine else "NOT FOUND")

r3 = call("delete_task", {"taskId": tid}, 3)
print("DELETED ok:", "deleted" in r3["result"]["content"][0]["text"])
