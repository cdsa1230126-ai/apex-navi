import json
import os
import socket
import sqlite3
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = 8765
DB_PATH = "anase_road_brain.db"
BACKUP_DIR = "received_json"


def init_db():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS ride_sessions (
            session_id INTEGER PRIMARY KEY AUTOINCREMENT,
            received_at TEXT,
            exported_at TEXT,
            persona_mode TEXT,
            learned_km REAL,
            hard_brake_count INTEGER,
            rest_stop_count INTEGER,
            ease_score INTEGER
        )
    """)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS driving_events (
            event_id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts TEXT,
            event_type TEXT,
            lat REAL,
            lng REAL,
            speed_kmh INTEGER,
            note TEXT
        )
    """)
    conn.commit()
    conn.close()


def save_telemetry_to_db(payload):
    now_str = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = os.path.join(BACKUP_DIR, f"telemetry_{now_str}.json")
    with open(backup_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    summary = payload.get("summary", {})
    learned_km = float(summary.get("learnedKm", 0.0))
    hard_brakes = int(summary.get("hardBrakeCount", 0))
    rest_stops = int(summary.get("restStopCount", 0))
    ease_score = max(60, min(100, 100 - hard_brakes * 3 + min(10, rest_stops * 2)))

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO ride_sessions (received_at, exported_at, persona_mode, learned_km, hard_brake_count, rest_stop_count, ease_score)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (
        datetime.now().isoformat(),
        payload.get("exportedAt", datetime.now().isoformat()),
        payload.get("personaMode", "beginner"),
        learned_km,
        hard_brakes,
        rest_stops,
        ease_score
    ))

    events = payload.get("events", [])
    for ev in events:
        cur.execute("""
            INSERT INTO driving_events (ts, event_type, lat, lng, speed_kmh, note)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            ev.get("ts"),
            ev.get("type"),
            ev.get("lat"),
            ev.get("lng"),
            ev.get("speedKmh", 0),
            ev.get("note", "")
        ))

    cur.execute("SELECT COUNT(*), COALESCE(SUM(learned_km), 0), COALESCE(SUM(hard_brake_count), 0) FROM ride_sessions")
    total_sessions, total_km, total_brakes = cur.fetchone()
    conn.commit()
    conn.close()

    return {
        "savedFile": backup_path,
        "addedEvents": len(events),
        "totalSessions": total_sessions,
        "totalLearnedKm": round(total_km, 2),
        "totalHardBrakes": total_brakes
    }


def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


class AnaseLocalHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/ping":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True, "server": "anase-local-pc"}).encode("utf-8"))
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/telemetry":
            content_len = int(self.headers.get("Content-Length", 0))
            raw_body = self.rfile.read(content_len).decode("utf-8")
            try:
                payload = json.loads(raw_body)
                stats = save_telemetry_to_db(payload)
                print(f"\n📥 [受信完了] イベント{stats['addedEvents']}件保存 -> 累積 {stats['totalLearnedKm']}km ({stats['totalSessions']}回)")

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": True, **stats}).encode("utf-8"))
            except Exception as e:
                self.send_response(400)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()


if __name__ == "__main__":
    init_db()
    local_ip = get_local_ip()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), AnaseLocalHandler)
    print("=====================================================")
    print("🌱 あなせナビ ローカル受信＆配信サーバー 起動中")
    print(f"📱 スマホのブラウザで開くURL : http://{local_ip}:{PORT}")
    print(f"📡 送信先PCアドレス          : http://{local_ip}:{PORT}")
    print(f"💾 保存先データベース        : {os.path.abspath(DB_PATH)}")
    print("=====================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nサーバーを停止しました。")