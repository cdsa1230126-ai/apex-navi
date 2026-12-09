import glob
import json
import os
import sqlite3
from datetime import datetime

# 動画・AI解析ライブラリ（未インストールでもJSON単体解析は動作します）
try:
    import cv2
    from ultralytics import YOLO
    HAS_VISION_AI = True
except ImportError:
    HAS_VISION_AI = False


DB_PATH = "anase_road_brain.db"


def init_database(conn):
    """あなせナビの『AI道路脳（SQLiteデータベース）』を初期化"""
    cur = conn.cursor()
    # 1. 走行セッション履歴
    cur.execute("""
        CREATE TABLE IF NOT EXISTS ride_sessions (
            session_id INTEGER PRIMARY KEY AUTOINCREMENT,
            exported_at TEXT,
            persona_mode TEXT,
            learned_km REAL,
            hard_brake_count INTEGER,
            rest_stop_count INTEGER,
            ease_score INTEGER
        )
    """)
    # 2. 危険・ヒヤリハット＆休憩イベントDB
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
    # 3. 動画AIが検出した道路特徴（路駐・標識・混雑度）
    cur.execute("""
        CREATE TABLE IF NOT EXISTS road_features (
            feature_id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_file TEXT,
            frame_sec REAL,
            detected_label TEXT,
            confidence REAL,
            risk_note TEXT
        )
    """)
    conn.commit()


def import_smartphone_telemetry(conn, json_pattern="anase_navi_telemetry_*.json"):
    """スマホから吸い上げたJSONファイルをすべて読み込んでDBへ統合"""
    files = sorted(glob.glob(json_pattern))
    if not files:
        print("⚠️ 取り込むJSONファイルが見つかりません（anase_navi_telemetry_*.json を同じフォルダに置いてください）")
        return

    cur = conn.cursor()
    for path in files:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)

        summary = data.get("summary", {})
        learned_km = summary.get("learnedKm", 0.0)
        hard_brakes = summary.get("hardBrakeCount", 0)
        rest_stops = summary.get("restStopCount", 0)
        ease_score = max(60, min(100, 100 - hard_brakes * 3 + min(10, rest_stops * 2)))

        cur.execute("""
            INSERT INTO ride_sessions (exported_at, persona_mode, learned_km, hard_brake_count, rest_stop_count, ease_score)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            data.get("exportedAt", datetime.now().isoformat()),
            data.get("personaMode", "beginner"),
            learned_km,
            hard_brakes,
            rest_stops,
            ease_score
        ))

        for ev in data.get("events", []):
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

        print(f"✅ JSON取込完了: {os.path.basename(path)} (学習距離: {learned_km}km / 急減速: {hard_brakes}回)")

    conn.commit()


def analyze_dashcam_video(conn, video_path):
    """ドラレコ・GoPro動画を2秒ごとに切り出し、YOLO26で路駐車両・交通環境を後解析"""
    if not os.path.exists(video_path):
        return
    if not HAS_VISION_AI:
        print("ℹ️ 動画AI解析をスキップ（実行するには `pip install ultralytics opencv-python` を実行）")
        return

    print(f"🎬 動画AI解析を開始します: {os.path.basename(video_path)}")
    model = YOLO("yolo26n.pt")  # 初回実行時に軽量モデルが自動ダウンロードされます
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    step_frames = int(fps * 2)  # スマホと同じ思想で2秒に1フレームだけ解析して高速化

    cur = conn.cursor()
    frame_idx = 0
    detected_total = 0

    while cap.isOpened():
        ret, frame = cap.read()
        if not ret:
            break

        if frame_idx % step_frames == 0:
            sec = round(frame_idx / fps, 1)
            results = model(frame, verbose=False)[0]
            h, w, _ = frame.shape

            for box in results.boxes:
                cls_id = int(box.cls[0])
                label = model.names[cls_id]
                conf = float(box.conf[0])
                if conf < 0.45:
                    continue

                # 画面左端（x中心が画面幅の30%未満）に車やトラックがいる場合は「左車線路駐リスク」と判定
                x1, _, x2, _ = box.xyxy[0].tolist()
                center_x_ratio = ((x1 + x2) / 2) / w
                if label in ("car", "truck", "bus") and center_x_ratio < 0.32:
                    cur.execute("""
                        INSERT INTO road_features (video_file, frame_sec, detected_label, confidence, risk_note)
                        VALUES (?, ?, ?, ?, ?)
                    """, (os.path.basename(video_path), sec, label, round(conf, 2), "左車線に停車・路駐車両あり（真ん中キープ推奨）"))
                    detected_total += 1

        frame_idx += 1

    cap.release()
    conn.commit()
    print(f"🧠 動画解析完了: {detected_total}件の道路特徴（路駐リスク等）をDBに保存しました")


def export_personalized_profile_for_phone(conn, out_json="anase_personal_profile.json"):
    """蓄積したDBから『あなた専用のAI成長プロファイル』を生成（スマホへ戻す用）"""
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*), COALESCE(SUM(learned_km), 0), COALESCE(SUM(hard_brake_count), 0), COALESCE(SUM(rest_stop_count), 0) FROM ride_sessions")
    sessions, total_km, total_brakes, total_rests = cur.fetchone()

    cur.execute("SELECT lat, lng, speed_kmh, note FROM driving_events WHERE event_type = 'hard_brake' ORDER BY event_id DESC LIMIT 20")
    caution_spots = [
        {"lat": r[0], "lng": r[1], "speedKmh": r[2], "note": r[3]}
        for r in cur.fetchall()
    ]

    # 急減速が多い場合は自動で「早め通知倍率」を1.2倍に引き上げるパーソナライズ判定
    recommended_early_factor = 1.2 if (total_km > 0 and (total_brakes / max(1.0, total_km)) > 0.2) else 1.0

    profile = {
        "updatedAt": datetime.now().isoformat(),
        "totalSessions": sessions,
        "totalLearnedKm": round(total_km, 2),
        "totalHardBrakes": total_brakes,
        "totalRestStops": total_rests,
        "recommendedEarlyFactor": recommended_early_factor,
        "cautionSpots": caution_spots
    }

    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(profile, f, ensure_ascii=False, indent=2)

    print("\n==========================================")
    print("📊 あなせナビ PC統合レポート")
    print(f"・累積走行セッション: {sessions} 回")
    print(f"・累積AI学習距離    : {total_km:.1f} km")
    print(f"・累積ヒヤリ(急減速): {total_brakes} 回")
    print(f"・自動休憩検知回数  : {total_rests} 回")
    print(f"・推奨案内タイミング: {recommended_early_factor}倍")
    print(f"💾 DB保存先: {DB_PATH} / スマホ連携用: {out_json}")
    print("==========================================\n")


if __name__ == "__main__":
    conn = sqlite3.connect(DB_PATH)
    init_database(conn)
    import_smartphone_telemetry(conn)

    # 同じフォルダにある mp4 動画も自動解析
    for mp4 in sorted(glob.glob("*.mp4")):
        analyze_dashcam_video(conn, mp4)

    export_personalized_profile_for_phone(conn)
    conn.close()