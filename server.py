#!/usr/bin/env python3
import json
import os
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
DATA_DIR = os.path.join(BASE_DIR, "data")
EXPERIMENTS_FILE = os.path.join(DATA_DIR, "experiments.json")
PORT = int(os.environ.get("PORT", "8083"))

os.makedirs(DATA_DIR, exist_ok=True)
if not os.path.exists(EXPERIMENTS_FILE):
    with open(EXPERIMENTS_FILE, "w", encoding="utf-8") as f:
        json.dump([], f, indent=2)


def load_experiments():
    try:
        with open(EXPERIMENTS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, list) else []
    except Exception:
        return []


def save_experiments(items):
    tmp = EXPERIMENTS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f, indent=2)
    os.replace(tmp, EXPERIMENTS_FILE)


class ChromaHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC_DIR, **kwargs)

    def log_message(self, format, *args):
        pass

    def _send_json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/health":
            return self._send_json(200, {"status": "ok", "app": "chromalzw", "port": PORT})
        if parsed.path == "/api/experiments":
            return self._send_json(200, {"experiments": load_experiments()})
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/experiments":
            return self._send_json(404, {"error": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))
        except Exception as e:
            return self._send_json(400, {"error": f"Invalid JSON: {e}"})

        items = load_experiments()
        record = {
            "id": str(uuid.uuid4())[:8],
            "name": str(body.get("name", "Untitled Benchmark"))[:80],
            "scene": str(body.get("scene", "sunset")),
            "mode": str(body.get("mode", "rd-lzw")),
            "paletteSize": int(body.get("paletteSize", 64)),
            "lambda": float(body.get("lambda", 1.2)),
            "ditherStrength": float(body.get("ditherStrength", 0.75)),
            "frameReuse": bool(body.get("frameReuse", True)),
            "metrics": body.get("metrics", {}),
            "createdAt": time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime()),
        }
        items.insert(0, record)
        items = items[:40]
        save_experiments(items)
        return self._send_json(201, {"experiment": record, "experiments": items})

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/experiments/"):
            return self._send_json(404, {"error": "Not found"})
        exp_id = parsed.path.split("/")[-1]
        items = load_experiments()
        new_items = [x for x in items if x.get("id") != exp_id]
        save_experiments(new_items)
        return self._send_json(200, {"ok": True, "experiments": new_items})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), ChromaHandler)
    print(f"ChromaLZW server listening on http://127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
