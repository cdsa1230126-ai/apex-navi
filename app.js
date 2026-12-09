// ==========================================
// 0. PWA Service Worker 登録（ホーム画面アプリ化＆オフラインキャッシュ）
// ==========================================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// ==========================================
// 1. ユーザーカスタマイズ設定・AI助手席モード・高速2倍・BT維持
// ==========================================
const DEFAULT_NAV_CONFIG = {
  stage1Dist: 1000,       // ① 早め車線準備（1回目・一般道基準）
  stage2Dist: 500,        // ② 中間告知（2回目・一般道基準）
  stage3Dist: 200,        // ③ 減速準備（3回目・一般道基準）
  stage4Dist: 100,        // ④ 直前案内（4回目・一般道基準）
  rerouteDist: 35,        // ルート逸脱リルート判定距離(m)
  highwayAutoScale: true, // 時速70km以上で案内距離を自動2倍にする
  voiceChime: true,       // 案内前の「ポーン♪」チャイム音
  btKeepAlive: true,      // インカムBluetooth頭切れ防止（極小無音維持）
  voiceRate: 1.05,        // 読み上げ話速（初心者でも聞き取りやすい標準）
  voicePitch: 1.05        // 声の高さ
};

let navConfig = Object.assign(
  {},
  DEFAULT_NAV_CONFIG,
  JSON.parse(localStorage.getItem("apex_nav_config") || "{}")
);

// AI助手席サポートモード: "beginner" (初心者やさしい) | "standard" (標準バランス) | "minimal" (最小静か)
let aiPersonaMode = localStorage.getItem("anase_ai_persona") || "beginner";

let isHighwaySpeedMode = false;
let toastHideTimer = null;

function showVoiceToast(text, durationMs = 4500) {
  const toast = document.getElementById("intercomToast");
  const sub = document.getElementById("voiceSubtitle");
  if (!toast || !sub) return;
  sub.textContent = text;
  toast.classList.add("visible");
  if (toastHideTimer) clearTimeout(toastHideTimer);
  toastHideTimer = setTimeout(() => {
    toast.classList.remove("visible");
  }, durationMs);
}

function cycleAiPersona() {
  const order = ["beginner", "standard", "minimal"];
  aiPersonaMode = order[(order.indexOf(aiPersonaMode) + 1) % order.length];
  localStorage.setItem("anase_ai_persona", aiPersonaMode);
  syncAiPersonaUI();

  let msg = "";
  if (aiPersonaMode === "beginner") {
    msg = "初心者やさしいモードにしました。早めに車線や次の曲がり角を先読みして、落ち着いて走れるようサポートします。";
  } else if (aiPersonaMode === "standard") {
    msg = "標準バランスモードにしました。必要な車線案内と注意点を分かりやすくお伝えします。";
  } else {
    msg = "最小静かモードにしました。曲がる直前や危険な場所だけ静かにお知らせします。";
  }
  showVoiceToast(`🌱 ${msg}`, 3500);
  speakJapanese(msg);
}

function syncAiPersonaUI() {
  const btn = document.getElementById("aiPersonaBtn");
  const ico = document.getElementById("aiPersonaIcon");
  const title = document.getElementById("aiPersonaTitle");
  const sub = document.getElementById("aiPersonaSub");
  if (!btn) return;

  btn.classList.toggle("active", aiPersonaMode === "beginner");
  if (aiPersonaMode === "beginner") {
    if (ico) ico.textContent = "🌱";
    if (title) title.textContent = "AI: 初心者やさしい";
    if (sub) sub.textContent = "早め先読み・安心トーン案内";
  } else if (aiPersonaMode === "standard") {
    if (ico) ico.textContent = "🧭";
    if (title) title.textContent = "AI: 標準バランス";
    if (sub) sub.textContent = "車線支援＋要所アドバイス";
  } else {
    if (ico) ico.textContent = "🤫";
    if (title) title.textContent = "AI: 最小静かモード";
    if (sub) sub.textContent = "分岐直前と危険地点のみ通知";
  }
}

function updateHighwaySpeedState(speedKmh) {
  if (!navConfig.highwayAutoScale) {
    isHighwaySpeedMode = false;
    return;
  }
  const prevMode = isHighwaySpeedMode;
  if (!isHighwaySpeedMode && speedKmh >= 70) {
    isHighwaySpeedMode = true;
  } else if (isHighwaySpeedMode && speedKmh <= 55) {
    isHighwaySpeedMode = false;
  }

  if (prevMode !== isHighwaySpeedMode && isRouteActive && aiPersonaMode !== "minimal") {
    const modeMsg = isHighwaySpeedMode
      ? "高速道路のペースになりました。車線案内を普段より早めにお伝えしますね。"
      : "一般道のペースに戻りました。標準のタイミングでお知らせします。";
    showVoiceToast(`🛣️ ${modeMsg}`, 3200);
    speakJapanese(modeMsg);
  }
}

function getEffectiveNavDistances() {
  const mult = (navConfig.highwayAutoScale && isHighwaySpeedMode) ? 2 : 1;
  return {
    mult,
    s1: navConfig.stage1Dist * mult,
    s2: navConfig.stage2Dist * mult,
    s3: navConfig.stage3Dist * mult,
    s4: navConfig.stage4Dist * mult,
    reroute: navConfig.rerouteDist * mult
  };
}

// 「メートル」ではなく「目の前の風景・信号感覚」に変換して伝えるヘルパー
function formatFriendlyDistancePhrase(meters, roadName = "") {
  if (meters >= 900) return "少し先の交差点";
  if (meters >= 420) return "2つほど先の信号";
  if (meters >= 160) return "次の信号";
  if (meters >= 60) return "まもなくこの先";
  return "すぐここ";
}

function formatShortDistLabel(meters) {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters)}m`;
}

function saveNavConfig() {
  localStorage.setItem("apex_nav_config", JSON.stringify(navConfig));
}

function toggleHighwayAutoScale() {
  navConfig.highwayAutoScale = !navConfig.highwayAutoScale;
  if (!navConfig.highwayAutoScale) isHighwaySpeedMode = false;
  syncSettingsSlidersUI();
  saveNavConfig();
}

function toggleVoiceChime() {
  navConfig.voiceChime = !navConfig.voiceChime;
  syncSettingsSlidersUI();
  saveNavConfig();
  if (navConfig.voiceChime) playIntercomChime();
}

function toggleBtKeepAlive() {
  navConfig.btKeepAlive = !navConfig.btKeepAlive;
  syncSettingsSlidersUI();
  saveNavConfig();
  if (navConfig.btKeepAlive) {
    startBluetoothKeepAlive();
    showVoiceToast("🎧 インカムBluetooth接続維持をONにしました", 2800);
  } else {
    stopBluetoothKeepAlive();
  }
}

function syncSettingsSlidersUI() {
  document.getElementById("sliderStage1").value = navConfig.stage1Dist;
  document.getElementById("sliderStage2").value = navConfig.stage2Dist;
  document.getElementById("sliderStage3").value = navConfig.stage3Dist;
  document.getElementById("sliderStage4").value = navConfig.stage4Dist;
  document.getElementById("sliderRerouteDist").value = navConfig.rerouteDist;
  document.getElementById("sliderVoiceRate").value = navConfig.voiceRate;
  document.getElementById("sliderVoicePitch").value = navConfig.voicePitch;

  const hwBtn = document.getElementById("highwayAutoBtn");
  if (hwBtn) {
    hwBtn.classList.toggle("active", navConfig.highwayAutoScale);
    hwBtn.textContent = navConfig.highwayAutoScale ? "ON (自動2倍)" : "OFF (固定)";
  }

  const chimeBtn = document.getElementById("voiceChimeBtn");
  if (chimeBtn) {
    chimeBtn.classList.toggle("active", navConfig.voiceChime);
    chimeBtn.textContent = navConfig.voiceChime ? "ON (チャイム有)" : "OFF (音声のみ)";
  }

  const btBtn = document.getElementById("btKeepAliveBtn");
  if (btBtn) {
    btBtn.classList.toggle("active", navConfig.btKeepAlive);
    btBtn.textContent = navConfig.btKeepAlive ? "ON (接続維持)" : "OFF (標準)";
  }

  document.getElementById("valVoiceRate").textContent = `${Number(navConfig.voiceRate).toFixed(2)}倍`;
  document.getElementById("valVoicePitch").textContent = `${Number(navConfig.voicePitch).toFixed(2)}`;

  const hwSuffix = navConfig.highwayAutoScale;
  document.getElementById("valStage1").textContent = hwSuffix
    ? `${navConfig.stage1Dist}m (高速${navConfig.stage1Dist * 2}m)`
    : `${navConfig.stage1Dist}m手前`;
  document.getElementById("valStage2").textContent = hwSuffix
    ? `${navConfig.stage2Dist}m (高速${navConfig.stage2Dist * 2}m)`
    : `${navConfig.stage2Dist}m手前`;
  document.getElementById("valStage3").textContent = hwSuffix
    ? `${navConfig.stage3Dist}m (高速${navConfig.stage3Dist * 2}m)`
    : `${navConfig.stage3Dist}m手前`;
  document.getElementById("valStage4").textContent = hwSuffix
    ? `${navConfig.stage4Dist}m (高速${navConfig.stage4Dist * 2}m)`
    : `${navConfig.stage4Dist}m手前`;
  document.getElementById("valRerouteDist").textContent = hwSuffix
    ? `${navConfig.rerouteDist}m (高速${navConfig.rerouteDist * 2}m)`
    : `${navConfig.rerouteDist}m外れたら`;

  const preview = document.getElementById("highwayPreviewText");
  if (preview) {
    preview.textContent = navConfig.highwayAutoScale
      ? `一般道 (${navConfig.stage1Dist}/${navConfig.stage2Dist}/${navConfig.stage3Dist}/${navConfig.stage4Dist}m) → 70km/h以上で (${navConfig.stage1Dist * 2}/${navConfig.stage2Dist * 2}/${navConfig.stage3Dist * 2}/${navConfig.stage4Dist * 2}m)`
      : "高速道路でも一般道と同じ固定距離で案内します";
  }
}

function onSettingSliderChange() {
  let s1 = Number(document.getElementById("sliderStage1").value);
  let s2 = Number(document.getElementById("sliderStage2").value);
  let s3 = Number(document.getElementById("sliderStage3").value);
  let s4 = Number(document.getElementById("sliderStage4").value);
  const rr = Number(document.getElementById("sliderRerouteDist").value);
  const vRate = Number(document.getElementById("sliderVoiceRate").value);
  const vPitch = Number(document.getElementById("sliderVoicePitch").value);

  if (s2 >= s1) s2 = s1 - 100;
  if (s3 >= s2) s3 = s2 - 50;
  if (s4 >= s3) s4 = s3 - 30;

  navConfig = {
    ...navConfig,
    stage1Dist: s1,
    stage2Dist: s2,
    stage3Dist: s3,
    stage4Dist: s4,
    rerouteDist: rr,
    voiceRate: vRate,
    voicePitch: vPitch
  };

  syncSettingsSlidersUI();
  saveNavConfig();
}

function resetNavSettingsDefault() {
  navConfig = { ...DEFAULT_NAV_CONFIG };
  syncSettingsSlidersUI();
  saveNavConfig();
  speakJapanese("案内設定を初期値に戻しました。");
}

function testVoiceAnnouncement() {
  speakJapanese("2つほど先の信号を右折です。今のうちに落ち着いて一番右の車線へ寄っておきましょう。");
}

// ==========================================
// 2. Web Audio API インカムチャイム＆Bluetooth頭切れ防止
// ==========================================
let audioCtx = null;
let btKeepAliveNode = null;

function ensureAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) audioCtx = new AudioContextClass();
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function startBluetoothKeepAlive() {
  if (!navConfig.btKeepAlive || btKeepAliveNode) return;
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1) * 0.00005;
    }
    const whiteNoise = ctx.createBufferSource();
    whiteNoise.buffer = noiseBuffer;
    whiteNoise.loop = true;

    const gain = ctx.createGain();
    gain.gain.value = 0.01;
    whiteNoise.connect(gain);
    gain.connect(ctx.destination);
    whiteNoise.start(0);
    btKeepAliveNode = whiteNoise;
  } catch (e) {}
}

function stopBluetoothKeepAlive() {
  if (btKeepAliveNode) {
    try { btKeepAliveNode.stop(); } catch (e) {}
    btKeepAliveNode = null;
  }
}

window.addEventListener("pointerdown", () => {
  if (navConfig.btKeepAlive) startBluetoothKeepAlive();
}, { once: true });

function playIntercomChime() {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (navConfig.btKeepAlive) startBluetoothKeepAlive();

    const now = ctx.currentTime + 0.12;
    const notes = [
      { freq: 659.25, start: now, dur: 0.14 },
      { freq: 523.25, start: now + 0.13, dur: 0.24 }
    ];

    notes.forEach(n => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, n.start);

      gain.gain.setValueAtTime(0.001, n.start);
      gain.gain.exponentialRampToValueAtTime(0.18, n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(n.start);
      osc.stop(n.start + n.dur + 0.02);
    });
  } catch (e) {}
}

function speakJapanese(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();

  const startSpeech = () => {
    const uttr = new SpeechSynthesisUtterance(text);
    uttr.lang = "ja-JP";
    uttr.rate = navConfig.voiceRate || 1.05;
    uttr.pitch = navConfig.voicePitch || 1.05;
    window.speechSynthesis.speak(uttr);
  };

  if (navConfig.voiceChime) {
    playIntercomChime();
    setTimeout(startSpeech, 420);
  } else {
    startSpeech();
  }
}

// ==========================================
// 3. 軽量AI学習・疲労・運転成長エンジン（PCローカル送信連携）
// ==========================================
const DEFAULT_AI_LEARNING = {
  learnedKm: 0,
  hardBrakeCount: 0,
  restStopCount: 0,
  sharpCurveCount: 0,
  events: [] // [{ ts, type, lat, lng, speedKmh, note }]
};

let aiLearningState = Object.assign(
  {},
  DEFAULT_AI_LEARNING,
  JSON.parse(localStorage.getItem("anase_ai_learning") || "{}")
);

let prevSpeedForDecel = null;
let prevSpeedTs = 0;
let stopStartTs = null;
let restDetectedForCurrentStop = false;

function saveAiLearningState() {
  if (aiLearningState.events.length > 200) {
    aiLearningState.events = aiLearningState.events.slice(-200);
  }
  localStorage.setItem("anase_ai_learning", JSON.stringify(aiLearningState));
}

function recordAiEvent(type, lat, lng, speedKmh, note) {
  aiLearningState.events.push({
    ts: new Date().toISOString(),
    type,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    speedKmh: Math.round(speedKmh),
    note
  });
  saveAiLearningState();
  updateAiGrowthUI();
}

function evaluateAiTelemetry(lat, lng, speedKmh) {
  const now = Date.now();

  // ① 急減速（ヒヤリハット）検知：1.5秒以内に18km/h以上の急減速
  if (prevSpeedForDecel !== null && prevSpeedTs > 0) {
    const dtSec = (now - prevSpeedTs) / 1000;
    const dropKmh = prevSpeedForDecel - speedKmh;
    if (dtSec > 0.2 && dtSec <= 2.0 && dropKmh >= 18 && prevSpeedForDecel >= 25) {
      aiLearningState.hardBrakeCount++;
      recordAiEvent("hard_brake", lat, lng, speedKmh, `急減速検知 (-${Math.round(dropKmh)}km/h)`);
      if (aiPersonaMode === "beginner") {
        showVoiceToast("🧠 急減速を学習しました。この周辺は早めの減速を意識しましょう", 4000);
      }
    }
  }
  prevSpeedForDecel = speedKmh;
  prevSpeedTs = now;

  // ② 自動休憩検知（速度2km/h以下が5分以上継続で休憩判定）
  if (speedKmh <= 2) {
    if (stopStartTs === null) {
      stopStartTs = now;
      restDetectedForCurrentStop = false;
    } else if (!restDetectedForCurrentStop && (now - stopStartTs) >= 5 * 60 * 1000) {
      restDetectedForCurrentStop = true;
      aiLearningState.restStopCount++;
      rideStartTime = now;
      recordAiEvent("rest_stop", lat, lng, 0, "5分以上の休憩停車を自動検知");
      showVoiceToast("☕ 休憩を検知しました。連続運転タイマーをリセットします", 3500);
    }
  } else {
    stopStartTs = null;
    restDetectedForCurrentStop = false;
  }
}

function updateAiGrowthUI() {
  const km = aiLearningState.learnedKm;
  const lv = Math.max(1, Math.floor(km / 15) + 1);
  const penalty = aiLearningState.hardBrakeCount * 3;
  const score = Math.max(60, Math.min(100, 100 - penalty + Math.min(10, aiLearningState.restStopCount * 2)));

  const lvEl = document.getElementById("aiGrowthLevelText");
  const scoreEl = document.getElementById("aiEaseScoreVal");
  const hbEl = document.getElementById("aiHardBrakeVal");
  const restEl = document.getElementById("aiRestCountVal");
  const kmEl = document.getElementById("aiLearnedKmVal");
  const adviceEl = document.getElementById("aiPersonalAdviceText");
  const menuSub = document.getElementById("menuAiSub");

  if (lvEl) lvEl.textContent = `Lv.${lv} パートナー`;
  if (scoreEl) scoreEl.textContent = `${score} 点`;
  if (hbEl) hbEl.textContent = `${aiLearningState.hardBrakeCount} 回`;
  if (restEl) restEl.textContent = `${aiLearningState.restStopCount} 回`;
  if (kmEl) kmEl.textContent = `${km.toFixed(1)} km`;
  if (menuSub) menuSub.textContent = `Lv.${lv} ・ 安心度 ${score}点 ・ 学習${km.toFixed(0)}km`;

  if (adviceEl) {
    if (aiLearningState.hardBrakeCount >= 3) {
      adviceEl.textContent = "💡 AI分析: 急減速がやや多めです。交差点の2つ手前からアクセルを戻す早め案内を強化しています。";
    } else if (km >= 5) {
      adviceEl.textContent = "💡 AI分析: とても安定したスムーズなペースで走れています！この調子で気持ちよく走りましょう。";
    } else {
      adviceEl.textContent = "走行中の急減速・コーナリング・休憩間隔をスマホ負荷ゼロで自動記録し、あなた専用の安心案内を育てます。";
    }
  }
}

function exportAiTelemetryJSON() {
  const payload = {
    app: "あなせナビ (Anase Navi)",
    exportedAt: new Date().toISOString(),
    personaMode: aiPersonaMode,
    summary: {
      learnedKm: Number(aiLearningState.learnedKm.toFixed(2)),
      hardBrakeCount: aiLearningState.hardBrakeCount,
      restStopCount: aiLearningState.restStopCount
    },
    events: aiLearningState.events
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `anase_navi_telemetry_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showVoiceToast("📤 PC後解析用の軽量学習データ(JSON)を書き出しました", 3200);
}

// ==========================================
// 自宅PCローカル受信サーバーへの直接送信
// ==========================================
function loadPcServerUrl() {
  const saved = localStorage.getItem("anase_pc_server_url") || window.location.origin;
  const input = document.getElementById("pcServerUrlInput");
  if (input && saved.startsWith("http")) {
    input.value = saved;
  }
}

function savePcServerUrl() {
  const input = document.getElementById("pcServerUrlInput");
  if (!input) return;
  const val = input.value.trim().replace(/\/+$/, "");
  localStorage.setItem("anase_pc_server_url", val);
}

async function sendTelemetryToLocalPC() {
  const input = document.getElementById("pcServerUrlInput");
  let baseUrl = (input && input.value.trim()) ? input.value.trim().replace(/\/+$/, "") : window.location.origin;

  if (!baseUrl.startsWith("http")) {
    alert("PCのアドレスを入力してください（例: http://192.168.1.15:8765）");
    return;
  }
  savePcServerUrl();

  const payload = {
    app: "あなせナビ (Anase Navi)",
    exportedAt: new Date().toISOString(),
    personaMode: aiPersonaMode,
    summary: {
      learnedKm: Number(aiLearningState.learnedKm.toFixed(2)),
      hardBrakeCount: aiLearningState.hardBrakeCount,
      restStopCount: aiLearningState.restStopCount
    },
    events: aiLearningState.events
  };

  showVoiceToast("📡 自宅PCへ学習データを送信中...", 3000);

  try {
    const res = await fetch(`${baseUrl}/api/telemetry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result && result.ok) {
      const msg = `PCへの送信が完了しました！累積学習距離は${result.totalLearnedKm}キロです。`;
      showVoiceToast(`✅ ${msg}`, 4500);
      speakJapanese(msg);
    } else {
      alert("PC側でデータ保存エラーが発生しました。");
    }
  } catch (e) {
    alert(
      "PCに接続できませんでした。\n" +
      "1. PCとスマホが同じWi-Fiに繋がっているか\n" +
      "2. PC側で `python anase_local_server.py` が起動しているか\n" +
      "を確認してください。"
    );
  }
}

function resetAiLearningData() {
  aiLearningState = { ...DEFAULT_AI_LEARNING, events: [] };
  saveAiLearningState();
  updateAiGrowthUI();
  showVoiceToast("AI学習データをリセットしました", 2200);
}

// ==========================================
// 4. 統合メニュー・拡張メーター・熱暴走抑制・レインロック
// ==========================================
let showExtraHuds = false;
let isEcoThermalMode = false;

function openMainDrawer() {
  updateVehicleUI();
  updateAiGrowthUI();
  syncAiPersonaUI();
  document.getElementById("mainMenuDrawer").classList.add("open");
}

function closeMainDrawer() {
  document.getElementById("mainMenuDrawer").classList.remove("open");
}

function toggleExtraHuds() {
  showExtraHuds = !showExtraHuds;
  document.getElementById("weatherPillHud").style.display = showExtraHuds ? "block" : "none";
  document.getElementById("leanHud").style.display = showExtraHuds ? "block" : "none";
  document.getElementById("gpsDetailHud").style.display = showExtraHuds ? "block" : "none";
  document.getElementById("fuelRangeHud").style.display = showExtraHuds ? "block" : "none";

  const btn = document.getElementById("extraHudToggleBtn");
  const title = document.getElementById("extraHudTitle");
  if (btn) btn.classList.toggle("active", showExtraHuds);
  if (title) title.textContent = showExtraHuds ? "拡張メーター: ON" : "拡張メーター: OFF";

  if (showExtraHuds) {
    enableGyroSensors();
    updateVehicleUI();
  }
}

function toggleEcoThermalMode() {
  isEcoThermalMode = !isEcoThermalMode;
  const btn = document.getElementById("ecoThermalBtn");
  const title = document.getElementById("ecoThermalTitle");
  if (btn) btn.classList.toggle("active", isEcoThermalMode);
  if (title) title.textContent = isEcoThermalMode ? "熱暴走抑制: ON" : "熱暴走抑制: OFF";

  if (isEcoThermalMode) {
    isPitch3D = false;
    const tiltTitle = document.getElementById("tiltModeTitle");
    if (tiltTitle) tiltTitle.textContent = "視点: 真上2D (省電力)";
    map.easeTo({ pitch: 0, duration: 300 });
    showVoiceToast("🌡️ 熱暴走抑制モードON：2D表示＆描画負荷を低減します", 3200);
    speakJapanese("熱暴走抑制モードをオンにしました。スマホの発熱を抑えます。");
  } else {
    showVoiceToast("🌡️ 熱暴走抑制モードを解除しました", 2400);
  }
}

let rainUnlockTimer = null;
let rainProgressInterval = null;

function enableRainLock() {
  const overlay = document.getElementById("rainLockOverlay");
  const fill = document.getElementById("rainProgressFill");
  if (overlay) overlay.style.display = "flex";
  if (fill) fill.style.width = "0%";
  showVoiceToast("💧 レインロック有効：水滴での誤操作をブロックします", 3000);
  speakJapanese("レインロックを有効にしました。解除するときは下のボタンを2秒間長押ししてください。");
}

function startRainUnlockHold() {
  const fill = document.getElementById("rainProgressFill");
  const label = document.getElementById("rainLockLabel");
  if (label) label.textContent = "⏳ そのまま2秒間長押しで解除...";
  const start = Date.now();
  const duration = 2000;

  if (rainProgressInterval) clearInterval(rainProgressInterval);
  rainProgressInterval = setInterval(() => {
    const pct = Math.min(100, ((Date.now() - start) / duration) * 100);
    if (fill) fill.style.width = `${pct}%`;
  }, 40);

  rainUnlockTimer = setTimeout(() => {
    cancelRainUnlockHold();
    const overlay = document.getElementById("rainLockOverlay");
    if (overlay) overlay.style.display = "none";
    showVoiceToast("🔓 レインロックを解除しました", 2500);
    speakJapanese("レインロックを解除しました。");
  }, duration);
}

function cancelRainUnlockHold() {
  if (rainUnlockTimer) {
    clearTimeout(rainUnlockTimer);
    rainUnlockTimer = null;
  }
  if (rainProgressInterval) {
    clearInterval(rainProgressInterval);
    rainProgressInterval = null;
  }
  const fill = document.getElementById("rainProgressFill");
  const label = document.getElementById("rainLockLabel");
  if (fill) fill.style.width = "0%";
  if (label) label.textContent = "💧 レインロック中（水滴誤操作防止）";
}

// ==========================================
// 5. 状態管理・愛車メンテ・永続データ
// ==========================================
let currentLat = 35.4535;
let currentLng = 139.6345;
let prevLat = null;
let prevLng = null;
let currentHeading = 0;
let isHeadingUp = true;
let isPitch3D = true;
let autoFollow = true;
let autoRecenterTimer = null;
let watchId = null;
let isGpsActive = false;
let isRouteActive = false;
let isNorenOpen = false;
let isApproachZoomed = false;

let routePolicy = "major";

let activeDestName = "";
let activeDestCoord = null;
let waypointsList = [];
let wakeLock = null;

let offRouteStreakCount = 0;
const MAX_ACCEPTABLE_GPS_ACCURACY_M = 45;

const initialHour = new Date().getHours();
let isDarkMap = initialHour >= 18 || initialHour < 6;

const MAP_STYLES = {
  day: "https://tiles.openfreemap.org/styles/positron",
  night: "https://tiles.openfreemap.org/styles/dark"
};

let realTempC = 16;
let realWindMs = 3.2;
let realPrecipMm = 0;
let currentSpeedKmh = 0;
let totalDistanceKm = 0;
let maxSpeedKmh = 0;
let maxLeanLeft = 0;
let maxLeanRight = 0;
let rideStartTime = Date.now();
let lastWeatherFetch = 0;
let lastRestAlertMin = 0;
let lastLowFuelAlerted = false;

let currentRouteGeoJson = null;
let routeCoordinates = [];
let routeCumulativeMeters = [];
let totalRouteMeters = 0;
let totalRouteSeconds = 0;
let lastRerouteTime = 0;
let lastPositionUpdateTs = 0;

const DEFAULT_VEHICLE_STATE = {
  odometerKm: 12450.0,
  tripSinceRefuelKm: 40.0,
  fullTankRangeKm: 280,
  oilIntervalKm: 3000,
  tripSinceOilKm: 1150.0
};
let vehicleState = Object.assign(
  {},
  DEFAULT_VEHICLE_STATE,
  JSON.parse(localStorage.getItem("apex_vehicle") || "{}")
);

function saveVehicleState() {
  localStorage.setItem("apex_vehicle", JSON.stringify(vehicleState));
}

function updateVehicleUI() {
  const remainRange = Math.max(0, Math.round(vehicleState.fullTankRangeKm - vehicleState.tripSinceRefuelKm));
  const oilRemain = Math.max(0, Math.round(vehicleState.oilIntervalKm - vehicleState.tripSinceOilKm));
  const oilPct = Math.max(0, Math.min(100, Math.round((oilRemain / vehicleState.oilIntervalKm) * 100)));

  const odoEl = document.getElementById("vehOdoVal");
  const rangeEl = document.getElementById("vehRangeVal");
  const tripAEl = document.getElementById("vehTripAVal");
  const maxInput = document.getElementById("vehMaxRangeInput");
  const oilValEl = document.getElementById("vehOilRemainVal");
  const oilBarEl = document.getElementById("vehOilBarFill");
  const menuVehSub = document.getElementById("menuVehicleSub");
  const hudRangeEl = document.getElementById("hudRangeVal");
  const fuelBadge = document.getElementById("fuelRangeHud");

  if (odoEl) odoEl.textContent = `${Math.round(vehicleState.odometerKm).toLocaleString()} km`;
  if (rangeEl) {
    rangeEl.textContent = `${remainRange} km`;
    rangeEl.style.color = remainRange <= 50 ? "var(--accent-red)" : "var(--accent-green)";
  }
  if (tripAEl) tripAEl.textContent = `給油後 ${vehicleState.tripSinceRefuelKm.toFixed(1)} km 走行`;
  if (maxInput && document.activeElement !== maxInput) maxInput.value = vehicleState.fullTankRangeKm;
  if (oilValEl) oilValEl.textContent = `あと ${oilRemain.toLocaleString()} km`;
  if (oilBarEl) {
    oilBarEl.style.width = `${oilPct}%`;
    oilBarEl.style.background = oilRemain <= 300 ? "var(--accent-amber)" : "var(--accent-green)";
  }
  if (menuVehSub) menuVehSub.textContent = `残航続 ${remainRange}km / オイル残 ${oilRemain}km`;
  if (hudRangeEl) hudRangeEl.textContent = `${remainRange}km`;
  if (fuelBadge) fuelBadge.classList.toggle("low-fuel", remainRange <= 50);

  if (remainRange <= 50 && !lastLowFuelAlerted && (isGpsActive || isSimActive)) {
    lastLowFuelAlerted = true;
    const msg = `残り航続距離が${remainRange}キロになりました。メニューから最寄りのガソリンスタンドを経由地にできますよ。`;
    showVoiceToast(`⛽ ${msg}`, 5000);
    speakJapanese(msg);
  }
}

function updateVehicleSpecs() {
  const val = Number(document.getElementById("vehMaxRangeInput").value);
  if (val >= 50 && val <= 1000) {
    vehicleState.fullTankRangeKm = val;
    saveVehicleState();
    updateVehicleUI();
  }
}

function recordFullRefuel() {
  vehicleState.tripSinceRefuelKm = 0;
  lastLowFuelAlerted = false;
  saveVehicleState();
  updateVehicleUI();
  speakJapanese(`満タン給油を記録しました。航続距離を${vehicleState.fullTankRangeKm}キロにリセットしました。`);
}

function recordOilChange() {
  vehicleState.tripSinceOilKm = 0;
  saveVehicleState();
  updateVehicleUI();
  speakJapanese("オイル交換を記録しました。次回交換までの残距離をリセットしました。");
}

function setManualOdometer() {
  const val = Number(document.getElementById("vehOdoEditInput").value);
  if (val >= 0) {
    vehicleState.odometerKm = val;
    saveVehicleState();
    updateVehicleUI();
    document.getElementById("vehOdoEditInput").value = "";
    speakJapanese(`オドメーターを${Math.round(val)}キロに更新しました。`);
  }
}

const DEFAULT_FAVS = ["箱根大観山", "宮ヶ瀬ダム 鳥居原ふれあいの館", "大黒パーキングエリア", "江ノ島"];
let favoriteSpots = JSON.parse(localStorage.getItem("apex_favs") || "null") || DEFAULT_FAVS;
let savedRoutes = JSON.parse(localStorage.getItem("apex_saved_routes") || "[]");
let rideHistory = JSON.parse(localStorage.getItem("apex_history") || "[]");
let unlockedBadges = JSON.parse(localStorage.getItem("apex_badges") || "{}");

const RIDER_BADGES = [
  { id: "first_gps", icon: "🛰️", title: "ナビ起動", desc: "GPSを接続して走行を開始" },
  { id: "corner_25", icon: "🏍️", title: "峠マスター", desc: "バンク角 25°以上を記録" },
  { id: "night_rider", icon: "🌙", title: "ナイトライダー", desc: "夜間ダークモードで走行" },
  { id: "rain_rider", icon: "☔", title: "全天候ツアラー", desc: "雨天・ウェット路面を走破" },
  { id: "dist_50", icon: "🛣️", title: "ロングツアラー", desc: "1回の走行で50km以上走破" },
  { id: "voice_pro", icon: "🎙️", title: "ハンズフリー達人", desc: "音声指令で目的地・経由地を操作" }
];

function unlockBadge(badgeId) {
  if (unlockedBadges[badgeId]) return;
  const b = RIDER_BADGES.find(item => item.id === badgeId);
  if (!b) return;
  unlockedBadges[badgeId] = Date.now();
  localStorage.setItem("apex_badges", JSON.stringify(unlockedBadges));
  const msg = `称号「${b.title}」を獲得しました！`;
  showVoiceToast(`🏆 ${msg}`);
  speakJapanese(msg);
}

// ==========================================
// 6. 自車追従モード＆交差点300m自動ズームイン
// ==========================================
function setAutoFollowState(followState, scheduleAutoReturn = false) {
  autoFollow = followState;
  const btn = document.getElementById("recenterBtn");
  if (btn) {
    btn.classList.toggle("following", autoFollow);
    btn.classList.toggle("detached", !autoFollow);
    btn.textContent = autoFollow ? "🎯 追従中" : "🎯 現在地へ戻る";
  }

  if (autoRecenterTimer) {
    clearTimeout(autoRecenterTimer);
    autoRecenterTimer = null;
  }

  if (!autoFollow && scheduleAutoReturn && (isGpsActive || isSimActive)) {
    autoRecenterTimer = setTimeout(() => {
      recenterMap(true);
    }, 10000);
  }
}

function recenterMap(isSilent = false) {
  setAutoFollowState(true, false);
  map.easeTo({
    center: [currentLng, currentLat],
    zoom: isApproachZoomed ? 17.0 : 15.6,
    bearing: isHeadingUp ? currentHeading : 0,
    pitch: (isPitch3D && !isEcoThermalMode) ? 45 : 0,
    duration: isEcoThermalMode ? 250 : 500
  });
  if (!isSilent) {
    showVoiceToast("🎯 現在地の自動追従を再開しました", 2500);
  }
}

// ==========================================
// 7. 共通位置更新パイプライン（交差点自動ズーム＆AI学習連動）
// ==========================================
function processPositionUpdate({ latitude, longitude, speedKmh, headingDeg, altitudeM, accuracyM }) {
  const now = Date.now();
  if (isEcoThermalMode && now - lastPositionUpdateTs < 1200) return;
  lastPositionUpdateTs = now;

  const accM = Math.round(accuracyM);
  const isGoodSignal = accM <= MAX_ACCEPTABLE_GPS_ACCURACY_M;

  if (isGoodSignal && prevLat !== null && prevLng !== null) {
    const dKm = haversineKm(prevLat, prevLng, latitude, longitude);
    if (dKm > 0.002 && dKm < 0.8) {
      totalDistanceKm += dKm;
      vehicleState.odometerKm += dKm;
      vehicleState.tripSinceRefuelKm += dKm;
      vehicleState.tripSinceOilKm += dKm;
      aiLearningState.learnedKm += dKm;
      saveVehicleState();
      saveAiLearningState();
      updateVehicleUI();

      if (totalDistanceKm >= 50) unlockBadge("dist_50");
      trackCoords.push([longitude, latitude]);
      if (map.getSource("track-source")) {
        map.getSource("track-source").setData({
          type: "Feature",
          geometry: { type: "LineString", coordinates: trackCoords }
        });
      }
    }
  }

  if (headingDeg !== null && !isNaN(headingDeg)) {
    currentHeading = Math.round(headingDeg);
  } else if (isGoodSignal && prevLat !== null && (Math.abs(latitude - prevLat) > 0.00002 || Math.abs(longitude - prevLng) > 0.00002)) {
    currentHeading = Math.round(calcBearing(prevLat, prevLng, latitude, longitude));
  }

  if (isGoodSignal) {
    prevLat = latitude;
    prevLng = longitude;
  }
  currentLat = latitude;
  currentLng = longitude;

  riderMarker.setLngLat([currentLng, currentLat]);

  const kmh = Math.max(0, Math.round(speedKmh));
  currentSpeedKmh = kmh;
  if (kmh > maxSpeedKmh && kmh < 250) maxSpeedKmh = kmh;

  updateHighwaySpeedState(kmh);
  if (isGoodSignal) {
    evaluateAiTelemetry(currentLat, currentLng, kmh);
  }

  const elapsedMin = Math.floor((Date.now() - rideStartTime) / 60000);
  const hh = String(Math.floor(elapsedMin / 60)).padStart(2, "0");
  const mm = String(elapsedMin % 60).padStart(2, "0");
  const tripSummary = document.getElementById("tripSummaryText");
  if (tripSummary) tripSummary.textContent = `${totalDistanceKm.toFixed(1)}km / ${hh}:${mm}`;

  if (elapsedMin >= 60 && elapsedMin - lastRestAlertMin >= 60) {
    lastRestAlertMin = elapsedMin;
    const restMsg = `連続走行が${elapsedMin}分を超えました。集中力を保つため、次の道の駅やコンビニで一息入れましょう。`;
    showVoiceToast(`☕ ${restMsg}`, 5000);
    speakJapanese(restMsg);
  }

  const eff = getEffectiveNavDistances();
  if (isGpsActive) {
    document.getElementById("gpsToggleBtn").classList.add("active");
    document.getElementById("gpsBtnLabel").textContent = "実車GPS: 稼働中";
    document.getElementById("gpsBtnSub").textContent = isGoodSignal ? `逸脱${eff.reroute}m監視中` : `精度低下(±${accM}m)`;
  }

  const dotEl = document.getElementById("gpsDot");
  if (dotEl) dotEl.className = isGoodSignal ? "gps-status-dot active" : "gps-status-dot warn";
  const prefix = isSimActive ? "SIM" : "GPS";
  const statusEl = document.getElementById("gpsStatusText");
  if (statusEl) {
    statusEl.textContent = isGoodSignal ? `${prefix} OK (±${accM}m)` : `測位不安定 (±${accM}m)`;
  }

  evaluateLiveNavigation(currentLat, currentLng, kmh, accM);

  if (autoFollow) {
    const targetZoom = isApproachZoomed ? 17.0 : 15.5;
    map.easeTo({
      center: [currentLng, currentLat],
      zoom: targetZoom,
      bearing: isHeadingUp ? currentHeading : 0,
      pitch: (isPitch3D && !isEcoThermalMode) ? 45 : 0,
      duration: isEcoThermalMode ? 220 : 420
    });
  }

  fetchRealWeather(currentLat, currentLng);
  updateWeatherUI();
}

// ==========================================
// 8. 実走シミュレーション（デバッグ）エンジン
// ==========================================
let isSimActive = false;
let simTimer = null;
let simSpeedKmh = 40;
let simRouteIndex = 0;
let simSegmentProgress = 0;
let simTunnelNoiseOn = false;

let isSimDetourMode = false;
let simDetourCoords = [];
let simDetourIndex = 0;
let simDetourProgress = 0;

function toggleSimulationMode() {
  if (isSimActive) {
    stopSimulationMode();
  } else {
    startSimulationMode();
  }
}

async function startSimulationMode() {
  if (isGpsActive) toggleGPS();

  if (!isRouteActive || routeCoordinates.length < 2) {
    const input = document.getElementById("destInput");
    if (!input.value.trim()) input.value = "江ノ島";
    await searchAndRoute();
  }

  if (routeCoordinates.length < 2) return;

  isSimActive = true;
  isSimDetourMode = false;
  simRouteIndex = 0;
  simSegmentProgress = 0;
  recenterMap(true);

  document.getElementById("simControlPanel").classList.add("open");
  const simTile = document.getElementById("quickSimBtn");
  if (simTile) simTile.classList.add("running");
  const simTitle = document.getElementById("simTileTitle");
  if (simTitle) simTitle.textContent = "シミュレーション停止";

  setSimSpeed(40);
  speakJapanese("実走シミュレーションを開始します。仮想バイクがルート上を走行します。");

  if (simTimer) clearInterval(simTimer);
  simTimer = setInterval(tickSimulation, 500);
}

function stopSimulationMode() {
  isSimActive = false;
  isSimDetourMode = false;
  simDetourCoords = [];
  simTunnelNoiseOn = false;
  isApproachZoomed = false;
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
  isHighwaySpeedMode = false;

  document.getElementById("simControlPanel").classList.remove("open");
  const simTile = document.getElementById("quickSimBtn");
  if (simTile) simTile.classList.remove("running");
  const simTitle = document.getElementById("simTileTitle");
  if (simTitle) simTitle.textContent = "実走シミュレーション";

  document.getElementById("simTunnelBtn").classList.remove("noise-on");
  document.getElementById("simTunnelBtn").textContent = "🚇 トンネル誤差: OFF";
  const offBtn = document.getElementById("simOffRouteBtn");
  if (offBtn) {
    offBtn.classList.remove("offroute-active");
    offBtn.textContent = "↪️ 脇道へ逸脱テスト";
  }

  const gpsDot = document.getElementById("gpsDot");
  if (gpsDot) gpsDot.className = "gps-status-dot";
  const gpsTxt = document.getElementById("gpsStatusText");
  if (gpsTxt) gpsTxt.textContent = "GPS未接続";
}

function setSimSpeed(kmh) {
  simSpeedKmh = kmh;
  [40, 80, 160].forEach(v => {
    const btn = document.getElementById(`simSpd${v}`);
    if (btn) btn.classList.toggle("active", v === kmh);
  });
}

function toggleSimTunnelNoise() {
  simTunnelNoiseOn = !simTunnelNoiseOn;
  const btn = document.getElementById("simTunnelBtn");
  btn.classList.toggle("noise-on", simTunnelNoiseOn);
  btn.textContent = simTunnelNoiseOn ? "🚇 トンネル誤差: ON (±80m)" : "🚇 トンネル誤差: OFF";

  if (simTunnelNoiseOn) {
    speakJapanese("トンネル内の測位誤差を再現します。位置が飛んでも誤リルートを防ぎます。");
  }
}

async function triggerSimOffRoute() {
  if (!isSimActive || isSimDetourMode) return;

  const offBtn = document.getElementById("simOffRouteBtn");
  if (offBtn) {
    offBtn.classList.add("offroute-active");
    offBtn.textContent = "↪️ 脇道ルート取得中...";
  }

  try {
    const rad = ((currentHeading + 90) % 360) * Math.PI / 180;
    const dLat = (0.14 / 111.32) * Math.cos(rad);
    const dLng = (0.14 / (111.32 * Math.cos(currentLat * Math.PI / 180))) * Math.sin(rad);
    const sideLat = currentLat + dLat;
    const sideLng = currentLng + dLng;

    const url = `https://router.project-osrm.org/route/v1/driving/${currentLng},${currentLat};${sideLng},${sideLat}?overview=full&geometries=geojson`;
    const res = await fetchWithRetry(url);
    const data = await res.json();

    if (data.routes && data.routes.length > 0 && data.routes[0].geometry.coordinates.length >= 2) {
      simDetourCoords = data.routes[0].geometry.coordinates;
      simDetourIndex = 0;
      simDetourProgress = 0;
      isSimDetourMode = true;

      if (offBtn) offBtn.textContent = "↪️ 脇道へ逸脱走行中...";
      showVoiceToast("↪️ 脇道へ進入中... 35m離れると優しくリルートします");
      speakJapanese("脇道へ進入します。ルートから外れると自動で再計算します。");
    } else {
      if (offBtn) {
        offBtn.classList.remove("offroute-active");
        offBtn.textContent = "↪️ 脇道へ逸脱テスト";
      }
    }
  } catch (e) {
    if (offBtn) {
      offBtn.classList.remove("offroute-active");
      offBtn.textContent = "↪️ 脇道へ逸脱テスト";
    }
  }
}

function tickSimulation() {
  if (!isSimActive || !isRouteActive) return;

  if (isSimDetourMode && simDetourCoords.length >= 2) {
    let stepMeters = (simSpeedKmh * 1000 / 3600) * 0.5;

    while (stepMeters > 0 && simDetourIndex < simDetourCoords.length - 1) {
      const p1 = simDetourCoords[simDetourIndex];
      const p2 = simDetourCoords[simDetourIndex + 1];
      const segDistM = Math.max(0.5, haversineKm(p1[1], p1[0], p2[1], p2[0]) * 1000);
      const remainInSeg = segDistM * (1 - simDetourProgress);

      if (stepMeters < remainInSeg) {
        simDetourProgress += stepMeters / segDistM;
        stepMeters = 0;
      } else {
        stepMeters -= remainInSeg;
        simDetourIndex++;
        simDetourProgress = 0;
      }
    }

    if (simDetourIndex >= simDetourCoords.length - 1) {
      isSimDetourMode = false;
      const offBtn = document.getElementById("simOffRouteBtn");
      if (offBtn) {
        offBtn.classList.remove("offroute-active");
        offBtn.textContent = "↪️ 脇道へ逸脱テスト";
      }
      return;
    }

    const a = simDetourCoords[simDetourIndex];
    const b = simDetourCoords[simDetourIndex + 1];
    const simLng = a[0] + (b[0] - a[0]) * simDetourProgress;
    const simLat = a[1] + (b[1] - a[1]) * simDetourProgress;
    const heading = calcBearing(a[1], a[0], b[1], b[0]);

    processPositionUpdate({
      latitude: simLat,
      longitude: simLng,
      speedKmh: simSpeedKmh,
      headingDeg: heading,
      altitudeM: 24,
      accuracyM: simTunnelNoiseOn ? 80 : 7
    });
    return;
  }

  if (routeCoordinates.length < 2) return;
  let stepMeters = (simSpeedKmh * 1000 / 3600) * 0.5;

  while (stepMeters > 0 && simRouteIndex < routeCoordinates.length - 1) {
    const p1 = routeCoordinates[simRouteIndex];
    const p2 = routeCoordinates[simRouteIndex + 1];
    const segDistM = Math.max(0.5, haversineKm(p1[1], p1[0], p2[1], p2[0]) * 1000);
    const remainInSeg = segDistM * (1 - simSegmentProgress);

    if (stepMeters < remainInSeg) {
      simSegmentProgress += stepMeters / segDistM;
      stepMeters = 0;
    } else {
      stepMeters -= remainInSeg;
      simRouteIndex++;
      simSegmentProgress = 0;
    }
  }

  if (simRouteIndex >= routeCoordinates.length - 1) {
    const lastPt = routeCoordinates[routeCoordinates.length - 1];
    processPositionUpdate({
      latitude: lastPt[1],
      longitude: lastPt[0],
      speedKmh: 0,
      headingDeg: currentHeading,
      altitudeM: 18,
      accuracyM: 6
    });
    speakJapanese("シミュレーション目的地に到着しました。お疲れ様でした！");
    stopSimulationMode();
    return;
  }

  const a = routeCoordinates[simRouteIndex];
  const b = routeCoordinates[simRouteIndex + 1];
  let simLng = a[0] + (b[0] - a[0]) * simSegmentProgress;
  let simLat = a[1] + (b[1] - a[1]) * simSegmentProgress;
  const heading = calcBearing(a[1], a[0], b[1], b[0]);

  if (simTunnelNoiseOn) {
    simLng += 0.0006;
  }

  processPositionUpdate({
    latitude: simLat,
    longitude: simLng,
    speedKmh: simSpeedKmh,
    headingDeg: heading,
    altitudeM: 24,
    accuracyM: simTunnelNoiseOn ? 80 : 7
  });
}

// ==========================================
// 9. SOS長押し安全ロック & チュートリアル
// ==========================================
let sosHoldTimer = null;

function startSosHold() {
  const btn = document.getElementById("sosHoldBtn");
  const title = document.getElementById("sosTileTitle");
  if (btn) btn.classList.add("holding");
  if (title) title.textContent = "⏳ そのまま長押し...";
  sosHoldTimer = setTimeout(() => {
    cancelSosHold();
    closeMainDrawer();
    openSosModal();
  }, 1500);
}

function cancelSosHold() {
  if (sosHoldTimer) {
    clearTimeout(sosHoldTimer);
    sosHoldTimer = null;
  }
  const btn = document.getElementById("sosHoldBtn");
  const title = document.getElementById("sosTileTitle");
  if (btn) btn.classList.remove("holding");
  if (title) title.textContent = "緊急SOS (長押し)";
}

let tutStep = 0;
const tutorialMissions = [
  {
    badge: "MISSION 1 / 4",
    avatar: "🌱",
    sub: "ANASE NAVI - AI CO-PILOT",
    title: "あなたと成長する優しいAI助手席",
    desc: "「あと300m」と数字で言われても距離感が掴みにくい悩みを解決！巨大な方向アイコン・近づくほど縮む視覚バー・「次の信号を右」の優しい声で、初めての道でも焦らず走れます。",
    apiTag: "0.3秒直感HUD ＋ 風景タイミング案内",
    btnText: "🔔 やさしい音声案内テストをして次へ ▶"
  },
  {
    badge: "MISSION 2 / 4",
    avatar: "🛣️",
    sub: "STEP 2: STRESS-FREE ROUTING",
    title: "広い道優先 ＋ 連続分岐の先読み安心案内",
    desc: "細くて怖い生活道路を自動で避け、道幅の広い走りやすいルートを優先！さらに「右折したすぐ後に左折がある」ときは事前にカードでお知らせするので車線変更で焦りません。",
    apiTag: "広い道優先 ＋ 連続分岐先読みサポート",
    btnText: "📡 GPSと気象データを接続する ▶"
  },
  {
    badge: "MISSION 3 / 4",
    avatar: "🧠",
    sub: "STEP 3: LIGHTWEIGHT AI LEARNING",
    title: "スマホを熱くしない軽量AI学習＆PC連携",
    desc: "走行中の急減速や5分以上の休憩停車をスマホ負荷ゼロで自動学習し、帰宅後にPCへワンタップ送信して蓄積できます。雨天時は「💧ロック」で水滴誤操作を防止します。",
    apiTag: "軽量AI成長ログ ＋ 自宅PCローカル送信",
    btnText: "📐 バンク角センサーを有効化する ▶"
  },
  {
    badge: "MISSION 4 / 4",
    avatar: "🚀",
    sub: "FINAL MISSION: READY TO RIDE",
    title: "まずはサンプルルートで走り出そう！",
    desc: "「≡ メニュー」の「実走シミュレーション」を使えば、部屋にいながら実際の走行体験と音声案内をテストできます。さっそく江ノ島までのルートを見てみましょう！",
    apiTag: "実走シミュレーター搭載",
    btnText: "🚀 サンプルルートを検索して出発する！"
  }
];

function openTutorial(stepIdx = 0) {
  tutStep = stepIdx;
  renderTutorialStep();
  document.getElementById("tutorialOverlay").classList.add("open");
}

function closeTutorial() {
  document.getElementById("tutorialOverlay").classList.remove("open");
  try { localStorage.setItem("apex_navi_tut_done", "1"); } catch (e) {}
}

function renderTutorialStep() {
  const m = tutorialMissions[tutStep];
  document.getElementById("tutStepBadge").textContent = m.badge;
  document.getElementById("tutAvatar").textContent = m.avatar;
  document.getElementById("tutSub").textContent = m.sub;
  document.getElementById("tutTitle").textContent = m.title;
  document.getElementById("tutDesc").innerHTML = `${m.desc}<br><span class="tut-api-pill">${m.apiTag}</span>`;
  document.getElementById("tutActionBtn").textContent = m.btnText;

  for (let i = 0; i < 4; i++) {
    const bar = document.getElementById(`tutBar${i}`);
    bar.className = "tut-bar" + (i < tutStep ? " done" : i === tutStep ? " current" : "");
  }
}

function runTutorialStep() {
  if (tutStep === 0) {
    speakJapanese("こんにちは、あなせナビです。数字に頼らず、次の信号や車線を優しくお知らせしますね。");
    tutStep = 1;
    renderTutorialStep();
  } else if (tutStep === 1) {
    if (!isGpsActive) toggleGPS();
    speakJapanese("GPSと気象データを接続しました。次は軽量AI学習とセンサーを準備します。");
    tutStep = 2;
    renderTutorialStep();
  } else if (tutStep === 2) {
    enableGyroSensors();
    speakJapanese("準備が整いました。初めての道でも気持ちよく走りましょう！");
    tutStep = 3;
    renderTutorialStep();
  } else if (tutStep === 3) {
    closeTutorial();
    document.getElementById("destInput").value = "江ノ島";
    searchAndRoute();
  }
}

// ==========================================
// 10. ベクター地図（昼＆夜間ダーク切替 ＋ ルート線永続復元）
// ==========================================
const map = new maplibregl.Map({
  container: "vectorMap",
  style: isDarkMap ? MAP_STYLES.night : MAP_STYLES.day,
  center: [currentLng, currentLat],
  zoom: 15.5,
  pitch: 45,
  bearing: 0,
  attributionControl: false
});

const riderEl = document.createElement("div");
riderEl.className = "rider-pin";
riderEl.textContent = "🏍️";

const riderMarker = new maplibregl.Marker({ element: riderEl })
  .setLngLat([currentLng, currentLat])
  .addTo(map);

let destMarker = null;
let waypointMarkers = [];
let poiMarkers = [];
let generatedSteps = [];
let currentStepIdx = 0;
let trackCoords = [[currentLng, currentLat]];

function ensureRouteAndTrackLayers() {
  if (!map || !map.isStyleLoaded()) return;

  try {
    const routeDataToUse = currentRouteGeoJson || {
      type: "Feature",
      geometry: { type: "LineString", coordinates: [] }
    };

    if (!map.getSource("route-source")) {
      map.addSource("route-source", {
        type: "geojson",
        data: routeDataToUse
      });
    } else {
      map.getSource("route-source").setData(routeDataToUse);
    }

    if (!map.getLayer("route-casing")) {
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: "route-source",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": isDarkMap ? "#0284c7" : "#174ea6",
          "line-width": 13
        }
      });
    }

    if (!map.getLayer("route-line")) {
      map.addLayer({
        id: "route-line",
        type: "line",
        source: "route-source",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": routePolicy === "winding" ? "#00e676" : (isDarkMap ? "#38bdf8" : "#4285f4"),
          "line-width": 7.5
        }
      });
    } else {
      map.setPaintProperty(
        "route-line",
        "line-color",
        routePolicy === "winding" ? "#00e676" : (isDarkMap ? "#38bdf8" : "#4285f4")
      );
    }

    const trackDataToUse = {
      type: "Feature",
      geometry: { type: "LineString", coordinates: trackCoords }
    };

    if (!map.getSource("track-source")) {
      map.addSource("track-source", {
        type: "geojson",
        data: trackDataToUse
      });
    } else {
      map.getSource("track-source").setData(trackDataToUse);
    }

    if (!map.getLayer("track-line")) {
      map.addLayer({
        id: "track-line",
        type: "line",
        source: "track-source",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#00e676",
          "line-width": 4,
          "line-dasharray": [2, 1]
        }
      });
    }
  } catch (e) {}
}

map.on("load", () => {
  ensureRouteAndTrackLayers();
  syncThemeButtonsUI();
  syncAiPersonaUI();
  updateAiGrowthUI();
  loadPcServerUrl();
});

map.on("style.load", ensureRouteAndTrackLayers);
map.on("styledata", ensureRouteAndTrackLayers);
map.on("idle", ensureRouteAndTrackLayers);

function toggleMapTheme() {
  isDarkMap = !isDarkMap;
  map.setStyle(isDarkMap ? MAP_STYLES.night : MAP_STYLES.day);

  map.once("style.load", ensureRouteAndTrackLayers);
  setTimeout(ensureRouteAndTrackLayers, 300);
  setTimeout(ensureRouteAndTrackLayers, 900);

  syncThemeButtonsUI();
  if (isDarkMap) unlockBadge("night_rider");
  const msg = isDarkMap
    ? "夜間ダーク地図に切り替えました。"
    : "昼間のライト地図に切り替えました。";
  showVoiceToast(`🗺️ ${msg}`, 2500);
  speakJapanese(msg);
}

function syncThemeButtonsUI() {
  const viewport = document.getElementById("mapViewport");
  const sub = document.getElementById("mapThemeSub");
  viewport.classList.toggle("night-mode", isDarkMap);
  if (sub) sub.textContent = isDarkMap ? "現在: 夜間ダーク表示" : "現在: 昼ライト表示";
}

map.on("dragstart", () => {
  setAutoFollowState(false, true);
});

function togglePitchView() {
  isPitch3D = !isPitch3D;
  const title = document.getElementById("tiltModeTitle");
  if (title) title.textContent = isPitch3D ? "視点: ナビ3D" : "視点: 真上2D";
  map.easeTo({ pitch: (isPitch3D && !isEcoThermalMode) ? 45 : 0, duration: 400 });
}

function toggleHeadingUp() {
  isHeadingUp = !isHeadingUp;
  const btn = document.getElementById("headingModeBtn");
  const title = document.getElementById("headingModeTitle");
  if (btn) btn.classList.toggle("active", isHeadingUp);
  if (title) title.textContent = isHeadingUp ? "ヘディングUP" : "ノースUP (北上)";
  map.easeTo({ bearing: isHeadingUp ? currentHeading : 0, duration: 400 });
}

// ==========================================
// 11. APIリトライ＆オートコンプリート検索
// ==========================================
async function fetchWithRetry(url, options = {}, retries = 2, timeoutMs = 8000) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) return res;
    } catch (e) {
      clearTimeout(timer);
      if (attempt === retries) throw e;
    }
    await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
  }
}

let autocompleteDebounceTimer = null;

function onDestInputTyping() {
  const input = document.getElementById("destInput");
  const clearBtn = document.getElementById("clearInputBtn");
  const listEl = document.getElementById("autocompleteList");
  const val = input.value.trim();

  if (clearBtn) clearBtn.style.display = val.length > 0 ? "inline-block" : "none";
  if (autocompleteDebounceTimer) clearTimeout(autocompleteDebounceTimer);

  if (val.length < 2) {
    if (listEl) listEl.style.display = "none";
    return;
  }

  autocompleteDebounceTimer = setTimeout(async () => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(val)}&limit=4&accept-language=ja`;
      const res = await fetchWithRetry(url, {}, 1, 5000);
      const data = await res.json();
      if (!data || data.length === 0) {
        listEl.style.display = "none";
        return;
      }

      listEl.innerHTML = data.map((item) => {
        const title = item.display_name.split(",")[0];
        const sub = item.display_name.split(",").slice(1, 3).join(" ").trim();
        return `
          <div class="ac-item" onclick="selectAutocompleteDest('${title.replace(/'/g, "\\'")}', ${item.lat}, ${item.lon})">
            <div style="min-width:0;">
              <div class="ac-main">📍 ${title}</div>
              <div class="ac-sub">${sub || "候補地点"}</div>
            </div>
            <button class="ac-wp-btn" onclick="event.stopPropagation(); addWaypointItem('${title.replace(/'/g, "\\'")}', ${item.lat}, ${item.lon})">＋経由</button>
          </div>
        `;
      }).join("");
      listEl.style.display = "block";
    } catch (e) {
      listEl.style.display = "none";
    }
  }, 380);
}

function clearDestInput() {
  document.getElementById("destInput").value = "";
  document.getElementById("clearInputBtn").style.display = "none";
  document.getElementById("autocompleteList").style.display = "none";
}

function selectAutocompleteDest(name, lat, lng) {
  document.getElementById("destInput").value = name;
  document.getElementById("autocompleteList").style.display = "none";
  activeDestName = name;
  activeDestCoord = { lat: Number(lat), lng: Number(lng) };
  searchAndRoute(false, true);
}

// ==========================================
// 12. 複数経由地（A → B → C）管理
// ==========================================
function renderWaypointsStrip() {
  const strip = document.getElementById("waypointsStrip");
  if (!strip) return;
  if (waypointsList.length === 0) {
    strip.style.display = "none";
    strip.innerHTML = "";
    return;
  }
  strip.style.display = "flex";
  strip.innerHTML = waypointsList.map((wp, idx) => `
    <div class="wp-chip">
      <span>経由${idx + 1}: ${wp.name}</span>
      <button class="wp-chip-del" onclick="removeWaypointItem(${idx})">✕</button>
    </div>
  `).join("");
}

function addWaypointItem(name, lat, lng) {
  document.getElementById("autocompleteList").style.display = "none";
  waypointsList.push({ name, lat: Number(lat), lng: Number(lng) });
  renderWaypointsStrip();
  const msg = `経由地に「${name}」を追加しました。`;
  showVoiceToast(`📍 ${msg}`, 3000);
  speakJapanese(msg);

  if (isRouteActive && activeDestCoord) {
    searchAndRoute(true, true);
  }
}

function removeWaypointItem(idx) {
  const removed = waypointsList.splice(idx, 1)[0];
  renderWaypointsStrip();
  if (removed) showVoiceToast(`経由地「${removed.name}」を削除しました`, 2200);
  if (isRouteActive && activeDestCoord) {
    searchAndRoute(true, true);
  }
}

async function openWaypointPrompt() {
  const q = prompt("追加する経由地の施設名・地名を入力してください（例: 道志みち道の駅）");
  if (!q || !q.trim()) return;
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q.trim())}&limit=1&accept-language=ja`;
    const res = await fetchWithRetry(url);
    const data = await res.json();
    if (!data || data.length === 0) {
      alert("経由地が見つかりませんでした。");
      return;
    }
    const name = data[0].display_name.split(",")[0];
    addWaypointItem(name, parseFloat(data[0].lat), parseFloat(data[0].lon));
  } catch (e) {
    alert("経由地の検索に失敗しました。");
  }
}

// ==========================================
// 13. ルート方針（広い道優先 / ワインディング優先 / 標準最短）切替＆評価
// ==========================================
function cycleRoutePolicy() {
  const order = ["major", "winding", "shortest"];
  const nextIdx = (order.indexOf(routePolicy) + 1) % order.length;
  routePolicy = order[nextIdx];

  const btn = document.getElementById("routePolicyBtn");
  const ico = document.getElementById("routePolicyIcon");
  const title = document.getElementById("routePolicyTitle");
  const sub = document.getElementById("routePolicySub");

  if (btn) {
    btn.classList.remove("active", "winding-mode");
    if (routePolicy === "major") btn.classList.add("active");
    if (routePolicy === "winding") btn.classList.add("winding-mode");
  }

  let msg = "";
  if (routePolicy === "major") {
    if (ico) ico.textContent = "🛣️";
    if (title) title.textContent = "道選び: 広い道優先";
    if (sub) sub.textContent = "細い生活道路を回避";
    msg = "広い道優先モードにしました。見通しの良い幹線道路を優先します。";
  } else if (routePolicy === "winding") {
    if (ico) ico.textContent = "🏔️";
    if (title) title.textContent = "道選び: ワインディング";
    if (sub) sub.textContent = "快走路・カーブ区間を優先";
    msg = "ワインディング優先モードにしました。気持ちよく走れる快走路を優先します。";
  } else {
    if (ico) ico.textContent = "⚡";
    if (title) title.textContent = "道選び: 標準・最短";
    if (sub) sub.textContent = "時間・距離バランス重視";
    msg = "標準最短ルートモードに切り替えました。";
  }

  ensureRouteAndTrackLayers();
  showVoiceToast(`${ico ? ico.textContent : "🛣️"} ${msg}`, 2800);
  speakJapanese(msg);

  if (isRouteActive && (document.getElementById("destInput").value.trim() || activeDestCoord)) {
    searchAndRoute(false, Boolean(activeDestCoord));
  }
}

function calcRouteCurvinessScore(coords) {
  if (!coords || coords.length < 4) return 0;
  let totalTurnDeg = 0;
  let totalDistKm = 0;
  for (let i = 1; i < coords.length - 1; i++) {
    const b1 = calcBearing(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    const b2 = calcBearing(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
    let diff = Math.abs(b2 - b1);
    if (diff > 180) diff = 360 - diff;
    if (diff >= 12 && diff <= 135) totalTurnDeg += diff;
    totalDistKm += haversineKm(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
  }
  return totalDistKm > 0.2 ? totalTurnDeg / totalDistKm : 0;
}

function pickBestRouteForRider(routes) {
  if (!routes || routes.length === 0) return null;
  if (routePolicy === "shortest" || routes.length === 1) return routes[0];

  if (routePolicy === "winding") {
    let bestRoute = routes[0];
    let bestCurveScore = -1;
    routes.forEach((r) => {
      const score = calcRouteCurvinessScore(r.geometry.coordinates);
      if (score > bestCurveScore) {
        bestCurveScore = score;
        bestRoute = r;
      }
    });
    return bestRoute;
  }

  let bestRoute = routes[0];
  let bestMajorScore = -1;
  routes.forEach((r) => {
    let majorDistance = 0;
    let totalDistance = Math.max(1, r.distance);

    r.legs.forEach((leg) => {
      if (!leg.steps) return;
      leg.steps.forEach((st) => {
        const ref = st.ref || "";
        const name = st.name || "";
        const isMajor =
          ref.length > 0 ||
          /(国道|県道|都道|府道|道道|バイパス|街道|大通り|幹線|環状)/.test(name);
        if (isMajor) majorDistance += st.distance;
      });
    });

    const majorRatio = majorDistance / totalDistance;
    if (majorRatio > bestMajorScore) {
      bestMajorScore = majorRatio;
      bestRoute = r;
    }
  });

  return bestRoute;
}

// ==========================================
// 14. 音声コマンド
// ==========================================
function startVoiceCommand() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    const fallback = prompt("音声指令を入力してください（例: 近くのガソリンスタンドに寄る / 江ノ島へ行く）");
    if (fallback) processVoiceTranscript(fallback);
    return;
  }

  const btn = document.getElementById("micSearchBtn");
  if (btn) btn.classList.add("listening");
  showVoiceToast("🎙️ 聞き取り中... 目的地や「近くのGSに寄る」「駐輪場」と話してください", 6000);

  const rec = new SpeechRec();
  rec.lang = "ja-JP";
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  rec.onresult = (event) => {
    if (btn) btn.classList.remove("listening");
    const transcript = event.results[0][0].transcript;
    showVoiceToast(`🎙️ 認識: 「${transcript}」`, 3500);
    unlockBadge("voice_pro");
    processVoiceTranscript(transcript);
  };

  rec.onerror = () => {
    if (btn) btn.classList.remove("listening");
    speakJapanese("音声を聞き取れませんでした。もう一度お試しください。");
  };

  rec.onend = () => {
    if (btn) btn.classList.remove("listening");
  };

  rec.start();
}

function processVoiceTranscript(text) {
  if (/ガソリン|給油|スタンド/.test(text)) {
    searchNearbyPOI("fuel", true);
    return;
  }
  if (/コンビニ|セブン|ローソン|ファミマ/.test(text)) {
    searchNearbyPOI("convenience", true);
    return;
  }
  if (/トイレ|道の駅|休憩/.test(text)) {
    searchNearbyPOI("toilets", false);
    return;
  }
  if (/駐輪場|バイク置き場|駐車場/.test(text)) {
    searchNearbyPOI("motorcycle_parking", false);
    return;
  }
  if (/雨宿り|屋根/.test(text)) {
    searchNearbyPOI("shelter", true);
    return;
  }
  if (/案内終了|ルート解除|キャンセル/.test(text)) {
    resetToStandbyMode();
    speakJapanese("ルート案内を終了しました。");
    return;
  }

  const cleaned = text.replace(/(へ行く|に行く|まで案内|まで|へ案内|に行って|を検索)/g, "").trim();
  if (cleaned) {
    document.getElementById("destInput").value = cleaned;
    searchAndRoute();
  }
}

// ==========================================
// 15. 気象API＆走行風体感温度計算
// ==========================================
async function fetchRealWeather(lat, lng, placeName = null) {
  const now = Date.now();
  if (!placeName && now - lastWeatherFetch < 60000) return;
  lastWeatherFetch = now;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,wind_speed_10m,weather_code&wind_speed_unit=ms&timezone=Asia%2FTokyo`;
    const res = await fetchWithRetry(url, {}, 1, 6000);
    const data = await res.json();
    if (data && data.current) {
      realTempC = Math.round(data.current.temperature_2m);
      realWindMs = Number(data.current.wind_speed_10m.toFixed(1));
      realPrecipMm = data.current.precipitation;
      if (realPrecipMm > 0) unlockBadge("rain_rider");
      updateWeatherUI();
    }
  } catch (e) {}
}

function calcRiderWindChill(tempC, speedKmh, windMs) {
  const effectiveSpeedKmh = Math.max(speedKmh, windMs * 3.6);
  if (effectiveSpeedKmh < 5) return Math.round(tempC);
  const vPow = Math.pow(effectiveSpeedKmh, 0.16);
  return Math.round(13.12 + 0.6215 * tempC - 11.37 * vPow + 0.3965 * tempC * vPow);
}

function updateWeatherUI() {
  const chill = calcRiderWindChill(realTempC, currentSpeedKmh, realWindMs);
  const weatherIcon = realPrecipMm > 0 ? "🌧️" : realTempC <= 8 ? "🌥️" : "☀️";

  const tempEl = document.getElementById("weatherTemp");
  const chillEl = document.getElementById("chillBadge");
  const menuSummary = document.getElementById("menuWeatherSummary");

  if (tempEl) tempEl.textContent = `${weatherIcon} ${realTempC}℃`;
  if (chillEl) chillEl.textContent = `体感${chill}℃`;

  let riskLabel = `路面ドライ良好 / 風速${realWindMs}m/s`;
  if (realTempC <= 2 && realPrecipMm > 0) riskLabel = `❄️ 路面凍結警戒！風速${realWindMs}m/s`;
  else if (realPrecipMm > 0) riskLabel = `☔ ウェット路面注意 (${realPrecipMm}mm)`;
  else if (realWindMs >= 7.0) riskLabel = `🌬️ 強風注意 (風速${realWindMs}m/s)`;

  if (menuSummary) {
    menuSummary.textContent = `${weatherIcon} ${realTempC}℃（体感 ${chill}℃）・${riskLabel}`;
  }
}

// ==========================================
// 16. ポリライン累積距離計算＆ルート周辺タイル事前キャッシュ
// ==========================================
function buildPolylineCumulativeTable(coords) {
  routeCumulativeMeters = [0];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += haversineKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]) * 1000;
    routeCumulativeMeters.push(acc);
  }
  totalRouteMeters = acc;
}

function projectPositionOntoRoute(lat, lng) {
  if (!routeCoordinates || routeCoordinates.length < 2) {
    return { nearestIdx: 0, crossTrackMeters: Infinity, remainingRouteMeters: 0, routeBearing: currentHeading };
  }

  let bestIdx = 0;
  let minDistM = Infinity;
  for (let i = 0; i < routeCoordinates.length; i++) {
    const d = haversineKm(lat, lng, routeCoordinates[i][1], routeCoordinates[i][0]) * 1000;
    if (d < minDistM) {
      minDistM = d;
      bestIdx = i;
    }
  }

  const passedM = routeCumulativeMeters[bestIdx] || 0;
  const remM = Math.max(0, totalRouteMeters - passedM);

  const nextIdx = Math.min(routeCoordinates.length - 1, bestIdx + 1);
  const prevIdx = Math.max(0, nextIdx - 1);
  const segBearing = calcBearing(
    routeCoordinates[prevIdx][1],
    routeCoordinates[prevIdx][0],
    routeCoordinates[nextIdx][1],
    routeCoordinates[nextIdx][0]
  );

  return {
    nearestIdx: bestIdx,
    crossTrackMeters: minDistM,
    passedRouteMeters: passedM,
    remainingRouteMeters: remM,
    routeBearing: segBearing
  };
}

async function prefetchTilesAlongRoute(coords) {
  if (!coords || coords.length < 2) return;
  try {
    const sampleStep = Math.max(1, Math.floor(coords.length / 18));
    const zooms = [13, 15];
    const urls = new Set();

    for (let i = 0; i < coords.length; i += sampleStep) {
      const [lng, lat] = coords[i];
      zooms.forEach(z => {
        const n = Math.pow(2, z);
        const xtile = Math.floor(((lng + 180) / 360) * n);
        const latRad = (lat * Math.PI) / 180;
        const ytile = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
        urls.add(`https://tiles.openfreemap.org/planet/20241009_001001_pt/${z}/${xtile}/${ytile}.pbf`);
      });
    }

    const list = Array.from(urls).slice(0, 36);
    await Promise.allSettled(list.map(u => fetch(u, { mode: "cors" }).catch(() => {})));
  } catch (e) {}
}

// ==========================================
// 17. ルート検索・0.3秒視認HUD更新・暖簾リスト
// ==========================================
function setNorenOpen(openState) {
  isNorenOpen = openState;
  const wrap = document.getElementById("guidanceDropdownWrap");
  wrap.classList.toggle("open", isNorenOpen);
}

function toggleRouteDropdown() {
  if (isNorenOpen) {
    setNorenOpen(false);
    return;
  }
  if (!isRouteActive || generatedSteps.length === 0) {
    generatedSteps = demoScenarios;
    currentStepIdx = 0;
  }
  renderNorenList();
  setNorenOpen(true);
}

function renderNorenList() {
  const subEl = document.getElementById("routeListSub");
  const modeTag = routePolicy === "winding" ? "【ワインディング】" : routePolicy === "major" ? "【広い道優先】" : "【標準最短】";
  if (activeDestName) {
    subEl.textContent = `${modeTag}「${activeDestName}」全${generatedSteps.length}ステップ`;
  } else {
    subEl.textContent = "先読みシナリオ一覧（タップで切替）";
  }

  const container = document.getElementById("routeStepsContainer");
  container.innerHTML = generatedSteps.map((st, idx) => {
    const isCurrent = idx === currentStepIdx && isRouteActive;
    return `
      <div class="step-row ${isCurrent ? "current" : ""}" onclick="jumpToRouteStep(${idx})">
        <div class="step-turn-badge">${st.icon || "↑"}</div>
        <div class="step-body">
          <div class="step-top-line">
            <span class="step-num-tag">${isCurrent ? "● 案内中 / " : ""}STEP ${idx + 1} ・ ${st.landmarkPhrase}</span>
            <span class="step-dist-tag">${st.dist}</span>
          </div>
          <div class="step-main-text">${st.headline}</div>
          <div class="step-sub-advice">🎧 ${st.voice}</div>
        </div>
      </div>
    `;
  }).join("");
}

function jumpToRouteStep(idx) {
  setNorenOpen(false);
  currentStepIdx = idx;
  activateNavModeUI();
  applyGeneratedStep(idx, true);

  const st = generatedSteps[idx];
  if (st && st.location) {
    setAutoFollowState(false, true);
    map.easeTo({ center: st.location, zoom: 16.5, pitch: (isPitch3D && !isEcoThermalMode) ? 45 : 0, duration: 600 });
  }
}

function updateEtaDisplay(distMeters, durationSeconds) {
  const etaPill = document.getElementById("etaPill");
  if (!etaPill) return;
  if (!isRouteActive || distMeters <= 0) {
    etaPill.style.display = "none";
    return;
  }
  const arrival = new Date(Date.now() + durationSeconds * 1000);
  const hh = String(arrival.getHours()).padStart(2, "0");
  const mm = String(arrival.getMinutes()).padStart(2, "0");
  etaPill.style.display = "inline-block";
  etaPill.textContent = `${hh}:${mm}着`;
}

function resetToStandbyMode() {
  if (isSimActive) stopSimulationMode();
  setNorenOpen(false);
  isRouteActive = false;
  isApproachZoomed = false;
  activeDestName = "";
  activeDestCoord = null;
  waypointsList = [];
  renderWaypointsStrip();
  generatedSteps = [];
  currentStepIdx = 0;
  routeCoordinates = [];
  routeCumulativeMeters = [];
  offRouteStreakCount = 0;
  currentRouteGeoJson = { type: "Feature", geometry: { type: "LineString", coordinates: [] } };

  ensureRouteAndTrackLayers();
  if (destMarker) { destMarker.remove(); destMarker = null; }
  waypointMarkers.forEach(m => m.remove());
  waypointMarkers = [];

  document.getElementById("mapViewport").classList.remove("nav-active");
  document.getElementById("searchBarWrap").style.display = "flex";
  document.getElementById("guidanceDropdownWrap").style.display = "none";

  const actionBtn = document.getElementById("mainActionBtn");
  actionBtn.classList.remove("end-nav-mode");
  document.getElementById("mainActionIcon").textContent = "🎙️";
  document.getElementById("mainActionLabel").textContent = "音声で目的地を指示";
}

function activateNavModeUI() {
  isRouteActive = true;
  document.getElementById("mapViewport").classList.add("nav-active");
  document.getElementById("searchBarWrap").style.display = "none";
  document.getElementById("guidanceDropdownWrap").style.display = "block";

  const actionBtn = document.getElementById("mainActionBtn");
  actionBtn.classList.add("end-nav-mode");
  document.getElementById("mainActionIcon").textContent = "🏁";
  document.getElementById("mainActionLabel").textContent = "案内を終了する";
}

function handleBottomPrimaryBtn() {
  if (isRouteActive) {
    resetToStandbyMode();
    speakJapanese("ルート案内を終了しました。お疲れ様でした。");
  } else {
    startVoiceCommand();
  }
}

async function searchAndRoute(isReroute = false, useExistingCoord = false) {
  setNorenOpen(false);
  document.getElementById("autocompleteList").style.display = "none";
  offRouteStreakCount = 0;
  const query = document.getElementById("destInput").value.trim();
  if (!query && !activeDestCoord) {
    document.getElementById("destInput").focus();
    return;
  }

  if (!isReroute) {
    const policyLabel = routePolicy === "winding" ? "気持ちよく走れるワインディングルートで" : routePolicy === "major" ? "広い道優先で" : "";
    speakJapanese(`${query || activeDestName}まで${policyLabel}ルートを探しています。`);
    showVoiceToast(`🔍 「${query || activeDestName}」へルート計算中...`, 4000);
  }

  try {
    let destLat, destLng, destName;
    if ((isReroute || useExistingCoord) && activeDestCoord) {
      destLat = activeDestCoord.lat;
      destLng = activeDestCoord.lng;
      destName = activeDestName;
    } else {
      const geoUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1&accept-language=ja`;
      const geoRes = await fetchWithRetry(geoUrl);
      const geoData = await geoRes.json();

      if (!geoData || geoData.length === 0) {
        alert("目的地が見つかりませんでした。別の地名や施設名をお試しください。");
        resetToStandbyMode();
        return;
      }

      destLat = parseFloat(geoData[0].lat);
      destLng = parseFloat(geoData[0].lon);
      destName = geoData[0].display_name.split(",")[0];
      activeDestName = destName;
      activeDestCoord = { lat: destLat, lng: destLng };
      await fetchRealWeather(destLat, destLng, `${destName} 到着予報`);
    }

    const wpSegment = waypointsList.length > 0
      ? waypointsList.map(w => `${w.lng},${w.lat}`).join(";") + ";"
      : "";
    const coordStr = `${currentLng},${currentLat};${wpSegment}${destLng},${destLat}`;

    const excludeParam = bikeClassIdx === 2 ? "&exclude=motorway" : "";
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=true&alternatives=true${excludeParam}`;
    const routeRes = await fetchWithRetry(osrmUrl);
    const routeData = await routeRes.json();

    if (!routeData.routes || routeData.routes.length === 0) {
      alert("ルートを計算できませんでした。");
      resetToStandbyMode();
      return;
    }

    const route = pickBestRouteForRider(routeData.routes);
    routeCoordinates = route.geometry.coordinates;
    totalRouteSeconds = route.duration;
    buildPolylineCumulativeTable(routeCoordinates);
    prefetchTilesAlongRoute(routeCoordinates);

    if (isReroute && isSimActive) {
      simRouteIndex = 0;
      simSegmentProgress = 0;
      isSimDetourMode = false;
      const offBtn = document.getElementById("simOffRouteBtn");
      if (offBtn) {
        offBtn.classList.remove("offroute-active");
        offBtn.textContent = "↪️ 脇道へ逸脱テスト";
      }
    }

    currentRouteGeoJson = {
      type: "Feature",
      geometry: route.geometry
    };

    ensureRouteAndTrackLayers();

    if (destMarker) destMarker.remove();
    destMarker = new maplibregl.Marker({ color: "#ea4335" })
      .setLngLat([destLng, destLat])
      .setPopup(new maplibregl.Popup().setHTML(`<b>🏁 ${destName}</b>`))
      .addTo(map);
    if (!isReroute) destMarker.togglePopup();

    waypointMarkers.forEach(m => m.remove());
    waypointMarkers = waypointsList.map((wp, idx) =>
      new maplibregl.Marker({ color: "#00e676" })
        .setLngLat([wp.lng, wp.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>📍 経由${idx + 1}: ${wp.name}</b>`))
        .addTo(map)
    );

    if (!isReroute && !isSimActive) {
      setAutoFollowState(false, false);
      const bounds = routeCoordinates.reduce(
        (b, c) => b.extend(c),
        new maplibregl.LngLatBounds(routeCoordinates[0], routeCoordinates[0])
      );
      map.fitBounds(bounds, { padding: 60, pitch: 20 });

      setTimeout(() => {
        if (isRouteActive && !autoFollow) {
          recenterMap(true);
        }
      }, 2200);
    }

    const allOsrmSteps = route.legs.flatMap((leg, legIdx) =>
      leg.steps.map(s => ({ ...s, _legIdx: legIdx }))
    );
    generatedSteps = buildRiderProactiveSteps(allOsrmSteps, destName, route.distance);
    currentStepIdx = 0;
    activateNavModeUI();
    updateEtaDisplay(totalRouteMeters, totalRouteSeconds);
    applyGeneratedStep(0, !isReroute);

  } catch (err) {
    console.error(err);
    if (!isReroute) {
      alert("ルート検索中に通信エラーが発生しました。");
      resetToStandbyMode();
    }
  }
}

// ==========================================
// 18. 風景・車線・安心トーンに基づくステップ生成（あなせナビ核心ロジック）
// ==========================================
function buildRiderProactiveSteps(osrmSteps, destName, totalDistMeters) {
  const steps = [];
  const totalKm = (totalDistMeters / 1000).toFixed(1);

  osrmSteps.forEach((st) => {
    const mod = st.maneuver.modifier || "";
    const type = st.maneuver.type || "";
    const distM = Math.round(st.distance);
    const roadName = st.ref ? `${st.ref} ${st.name || ""}`.trim() : (st.name || "");
    const loc = st.maneuver.location || null;

    let routeOffsetM = null;
    if (loc && routeCoordinates.length > 1) {
      const proj = projectPositionOntoRoute(loc[1], loc[0]);
      routeOffsetM = proj.passedRouteMeters;
    }

    const pushStepWithCruiseFollowup = (stepObj) => {
      stepObj.routeOffsetM = routeOffsetM;
      stepObj.initialDistM = Math.max(100, distM);
      steps.push(stepObj);

      if (distM >= 800 && type !== "arrive") {
        const cruiseKm = (distM / 1000).toFixed(1);
        steps.push({
          icon: "↑",
          turnWord: "直進",
          turnAction: "道なり直進",
          laneAction: "走行車線をキープ",
          landmarkPhrase: `しばらく道なり直進`,
          dist: `${cruiseKm}km`,
          initialDistM: distM,
          headline: "このまま道なり直進で大丈夫です",
          cardClass: "highlight-cyan",
          location: null,
          routeOffsetM: null,
          isCruiseInfo: true,
          lanes: [{ text: "↑", state: "" }, { text: "↑ 直進キープ", state: "recommended" }, { text: "↑", state: "" }],
          voice: `この先はしばらく道なり直進です。肩の力を抜いて気持ちよく走りましょう。`
        });
      }
    };

    const friendlyPlace = formatFriendlyDistancePhrase(distM, roadName);

    if (type === "arrive") {
      if (waypointsList[st._legIdx] && st._legIdx < waypointsList.length) {
        const wpName = waypointsList[st._legIdx].name;
        pushStepWithCruiseFollowup({
          icon: "📍",
          turnWord: "経由地",
          turnAction: `${wpName}へ立ち寄り`,
          laneAction: "左車線へ寄って減速",
          landmarkPhrase: `まもなく経由地「${wpName}」`,
          dist: "経由地",
          headline: `落ち着いて左へ寄って立ち寄りましょう`,
          cardClass: "highlight-green",
          location: loc,
          lanes: [{ text: "↰ 進入", state: "recommended" }, { text: "↑", state: "" }, { text: "↑", state: "" }],
          voice: `まもなく経由地の${wpName}です。ウインカーを出してゆっくり減速しましょう。`
        });
      } else {
        pushStepWithCruiseFollowup({
          icon: "🏁",
          turnWord: "到着",
          turnAction: `${destName}周辺へ到着`,
          laneAction: "バイクを停められる場所を確認",
          landmarkPhrase: `まもなく目的地「${destName}」`,
          dist: "ゴール",
          headline: "お疲れ様でした！駐輪場所を探しましょう",
          cardClass: "highlight-cyan",
          location: loc,
          lanes: [{ text: "↑", state: "" }, { text: "🏁 到着", state: "recommended" }, { text: "↑", state: "" }],
          voice: `まもなく目的地の${destName}周辺に到着します。バイクを停められる場所を探しましょう。お疲れ様でした！`
        });
      }
    } else if (mod.includes("sharp")) {
      pushStepWithCruiseFollowup({
        icon: "🌀",
        turnWord: "急カーブ",
        turnAction: "急カーブ",
        laneAction: "手前の直線で十分に減速",
        landmarkPhrase: `${friendlyPlace}に急カーブ`,
        dist: formatShortDistLabel(Math.max(100, distM)),
        headline: "急カーブ！手前の直線でゆっくり減速",
        cardClass: "highlight-red",
        location: loc,
        lanes: [
          { text: "⚠️ 減速", state: "curve-warn" },
          { text: "🌀 急カーブ", state: "curve-warn" },
          { text: "⚠️ 減速", state: "curve-warn" }
        ],
        voice: `${friendlyPlace}に急カーブがあります。カーブに入る前の直線でしっかりスピードを落としておきましょう。`
      });
    } else if (type === "merge") {
      pushStepWithCruiseFollowup({
        icon: "🔀",
        turnWord: "合流",
        turnAction: "本線へ合流",
        laneAction: "本線の流れに合わせて加速合流",
        landmarkPhrase: `${friendlyPlace}で本線へ合流`,
        dist: formatShortDistLabel(Math.max(120, distM)),
        headline: "合流です！本線の速度に合わせて進入",
        cardClass: "highlight-amber",
        location: loc,
        lanes: [
          { text: "🔀 合流", state: "parked-warn" },
          { text: "↑ 本線", state: "recommended" },
          { text: "↑", state: "" }
        ],
        voice: `${friendlyPlace}で本線へ合流します。ミラーと目視で安全を確認して、スムーズに合流しましょう。`
      });
    } else if (mod.includes("right")) {
      pushStepWithCruiseFollowup({
        icon: "↱",
        turnWord: "右折",
        turnAction: "右折",
        laneAction: "落ち着いて一番右の車線へ",
        landmarkPhrase: `${friendlyPlace}を右折`,
        dist: formatShortDistLabel(Math.max(150, distM)),
        headline: "今のうちに一番右の車線へ寄りましょう",
        cardClass: "highlight-green",
        location: loc,
        lanes: [
          { text: "↑", state: "" },
          { text: "↑", state: "" },
          { text: "↱ 右折", state: "recommended" }
        ],
        voice: `${friendlyPlace}を右折します。今のうちに落ち着いて一番右の車線へ寄っておきましょう。`
      });
    } else if (mod.includes("left")) {
      const isUrban = distM < 600;
      pushStepWithCruiseFollowup({
        icon: "↰",
        turnWord: "左折",
        turnAction: "左折",
        laneAction: isUrban ? "路駐に注意しつつ左車線へ" : "左車線へ寄って左折準備",
        landmarkPhrase: `${friendlyPlace}を左折`,
        dist: formatShortDistLabel(Math.max(100, distM)),
        headline: isUrban ? "路駐注意！真ん中キープ後、直前で左へ" : "落ち着いて左車線へ寄りましょう",
        cardClass: isUrban ? "highlight-amber" : "highlight-green",
        location: loc,
        lanes: isUrban
          ? [{ text: "⚠️ 路駐", state: "parked-warn" }, { text: "↑ キープ", state: "recommended" }, { text: "↑", state: "" }]
          : [{ text: "↰ 左折", state: "recommended" }, { text: "↑", state: "" }, { text: "↑", state: "" }],
        voice: isUrban
          ? `${friendlyPlace}を左折しますが、左車線に路上駐車があるかもしれません。直前まで真ん中を走ると安心です。`
          : `${friendlyPlace}を左折します。左後方を確認してゆっくり左車線へ寄りましょう。`
      });
    }
  });

  if (steps.length === 0) {
    steps.push({
      icon: "↑",
      turnWord: "直進",
      turnAction: "道なり直進",
      laneAction: "走行車線をキープ",
      landmarkPhrase: `${destName}へ案内開始`,
      dist: `${totalKm}km`,
      initialDistM: totalDistMeters,
      headline: "道なり直進！気持ちよく出発しましょう",
      cardClass: "highlight-cyan",
      location: null,
      routeOffsetM: null,
      lanes: [{ text: "↑", state: "" }, { text: "↑ 直進", state: "recommended" }, { text: "↑", state: "" }],
      voice: `${destName}までルートを設定しました。焦らず気持ちよく出発しましょう。`
    });
  }
  return steps;
}

function updateApproachGaugeUI(remainMeters, baseMaxMeters = 600) {
  const fill = document.getElementById("approachBarFill");
  const distTag = document.getElementById("distTag");
  if (!fill || !distTag) return;

  distTag.textContent = formatShortDistLabel(remainMeters);
  const clamped = Math.max(0, Math.min(baseMaxMeters, remainMeters));
  const pct = Math.max(6, Math.round((clamped / baseMaxMeters) * 100));
  fill.style.width = `${pct}%`;

  fill.classList.remove("near", "imminent");
  if (remainMeters <= 120) {
    fill.classList.add("imminent");
  } else if (remainMeters <= 300) {
    fill.classList.add("near");
  }
}

function applyGeneratedStep(idx, speak = true) {
  const st = generatedSteps[idx];
  if (!st) return;

  const card = document.getElementById("guidanceCard");
  card.className = "guidance-card clickable " + st.cardClass;
  document.getElementById("heroTurnIcon").textContent = st.icon || "↑";
  document.getElementById("heroTurnWord").textContent = st.turnWord || "直進";
  document.getElementById("landmarkTiming").textContent = st.landmarkPhrase || st.signalText || "道なり直進";
  document.getElementById("actionHeadline").textContent = st.headline;

  updateApproachGaugeUI(st.initialDistM || 500, Math.max(500, st.initialDistM || 500));

  document.getElementById("laneGuide").innerHTML = st.lanes.map(l =>
    `<div class="lane-box ${l.state}">${l.text}</div>`
  ).join("");

  const nextPreview = document.getElementById("nextStepPreview");
  let nextActionStep = null;
  for (let k = idx + 1; k < generatedSteps.length; k++) {
    if (!generatedSteps[k].isCruiseInfo) {
      nextActionStep = generatedSteps[k];
      break;
    }
  }
  if (nextPreview) {
    if (nextActionStep && (nextActionStep.initialDistM <= 450 || aiPersonaMode === "beginner")) {
      nextPreview.style.display = "flex";
      document.getElementById("nextStepIcon").textContent = nextActionStep.icon || "↑";
      document.getElementById("nextStepText").textContent = `${nextActionStep.turnAction}があります（早めに車線意識）`;
    } else {
      nextPreview.style.display = "none";
    }
  }

  if (isNorenOpen) renderNorenList();
  if (speak && aiPersonaMode !== "minimal") {
    showVoiceToast(st.voice);
    speakJapanese(st.voice);
  }
}

// ==========================================
// 19. リアルタイム誘導（風景タイミング表現 ＋ 視覚アプローチバー ＋ 自動ズーム）
// ==========================================
function evaluateLiveNavigation(lat, lng, speedKmh, gpsAccuracyM = 10) {
  if (!isRouteActive || generatedSteps.length === 0) return;

  const proj = projectPositionOntoRoute(lat, lng);
  if (proj.remainingRouteMeters > 0) {
    const ratio = totalRouteMeters > 0 ? (proj.remainingRouteMeters / totalRouteMeters) : 1;
    const estRemainingSec = totalRouteSeconds > 0
      ? totalRouteSeconds * ratio
      : proj.remainingRouteMeters / Math.max(8.3, (speedKmh || 35) / 3.6);
    updateEtaDisplay(proj.remainingRouteMeters, estRemainingSec);
  }

  const eff = getEffectiveNavDistances();

  if (generatedSteps[currentStepIdx] && generatedSteps[currentStepIdx].isCruiseInfo) {
    const nextReal = generatedSteps[currentStepIdx + 1];
    if (nextReal && nextReal.routeOffsetM !== null) {
      const roadDistToNext = Math.max(0, nextReal.routeOffsetM - proj.passedRouteMeters);
      if (roadDistToNext <= Math.max(1100, eff.s1 + 200)) {
        currentStepIdx++;
        applyGeneratedStep(currentStepIdx, false);
      }
    }
  }

  const curStep = generatedSteps[currentStepIdx];
  if (curStep && curStep.location) {
    const straightDistM = haversineKm(lat, lng, curStep.location[1], curStep.location[0]) * 1000;
    const roadDistM = (curStep.routeOffsetM !== null && proj.crossTrackMeters < 80)
      ? Math.max(straightDistM, curStep.routeOffsetM - proj.passedRouteMeters)
      : straightDistM;
    const distM = Math.round(roadDistM);

    updateApproachGaugeUI(distM, eff.mult === 2 ? 1200 : 600);
    isApproachZoomed = distM <= (eff.mult === 2 ? 500 : 300);

    const landmarkEl = document.getElementById("landmarkTiming");
    if (landmarkEl && !curStep.isCruiseInfo) {
      const livePhrase = formatFriendlyDistancePhrase(distM);
      landmarkEl.textContent = `${livePhrase}を${curStep.turnAction}`;
    }

    const action = curStep.turnAction || curStep.headline;
    const laneMsg = curStep.laneAction || curStep.headline;
    const passThreshold = eff.mult === 2 ? 45 : 28;

    let followUpHint = "";
    const nextReal = generatedSteps.slice(currentStepIdx + 1).find(s => !s.isCruiseInfo);
    if (nextReal && nextReal.initialDistM <= 350 && aiPersonaMode === "beginner") {
      followUpHint = ` 曲がったすぐ先に${nextReal.turnAction}もあるので、焦らず進みましょう。`;
    }

    if (distM <= eff.s1 && distM > eff.s2 && !curStep._announcedStage1 && aiPersonaMode !== "minimal") {
      curStep._announcedStage1 = true;
      const msg = `少し先の交差点を${action}です。今のうちに${laneMsg}。`;
      showVoiceToast(msg);
      speakJapanese(msg);
    } else if (distM <= eff.s2 && distM > eff.s3 && !curStep._announcedStage2 && aiPersonaMode !== "minimal") {
      curStep._announcedStage2 = true;
      const msg = `2つほど先の信号を${action}です。${laneMsg}。${followUpHint}`;
      showVoiceToast(msg);
      speakJapanese(msg);
    } else if (distM <= eff.s3 && distM > eff.s4 && !curStep._announcedStage3) {
      curStep._announcedStage3 = true;
      const msg = `次の信号を${action}です。ウインカーを出して減速しましょう。`;
      showVoiceToast(msg);
      speakJapanese(msg);
    } else if (distM <= eff.s4 && distM > passThreshold && !curStep._announcedStage4) {
      curStep._announcedStage4 = true;
      const msg = `まもなくこの先を${action}です。`;
      showVoiceToast(msg);
      speakJapanese(msg);
    } else if (straightDistM <= passThreshold && currentStepIdx < generatedSteps.length - 1) {
      isApproachZoomed = false;
      currentStepIdx++;
      applyGeneratedStep(currentStepIdx, true);
    }
  } else {
    isApproachZoomed = false;
  }

  if (gpsAccuracyM > MAX_ACCEPTABLE_GPS_ACCURACY_M) {
    offRouteStreakCount = 0;
    return;
  }

  if (routeCoordinates.length > 2 && Date.now() - lastRerouteTime > 10000) {
    const minDistM = proj.crossTrackMeters;
    let headingDiff = Math.abs(currentHeading - proj.routeBearing);
    if (headingDiff > 180) headingDiff = 360 - headingDiff;

    const isParallelFrontage = minDistM < 60 && headingDiff < 35 && speedKmh > 15;

    if (minDistM > eff.reroute && !isParallelFrontage) {
      offRouteStreakCount++;
      if (offRouteStreakCount >= 2) {
        offRouteStreakCount = 0;
        lastRerouteTime = Date.now();
        const msg = "道が変わりましたね。大丈夫です、今の場所から新しいルートをお探しします。";
        showVoiceToast(`🔄 ${msg}`);
        speakJapanese(msg);
        searchAndRoute(true, true);
      }
    } else {
      offRouteStreakCount = 0;
    }
  }
}

// ==========================================
// 20. 周辺スポット検索（GS / コンビニ / トイレ / バイク駐輪場 / 雨宿り）
// ==========================================
async function searchNearbyPOI(type, setAsWaypoint = false) {
  setNorenOpen(false);
  const labels = {
    fuel: "ガソリンスタンド",
    convenience: "コンビニ",
    toilets: "トイレ・休憩所",
    motorcycle_parking: "バイク駐輪場",
    shelter: "屋根・雨宿りスポット"
  };
  const icons = {
    fuel: "⛽",
    convenience: "🏪",
    toilets: "🚻",
    motorcycle_parking: "🅿️",
    shelter: "☂️"
  };
  const tagMap = {
    fuel: `node["amenity"="fuel"](around:4000,${currentLat},${currentLng});`,
    convenience: `node["shop"="convenience"](around:3000,${currentLat},${currentLng});`,
    toilets: `node["amenity"="toilets"](around:3500,${currentLat},${currentLng});`,
    motorcycle_parking: `node["amenity"="motorcycle_parking"](around:4000,${currentLat},${currentLng});way["amenity"="motorcycle_parking"](around:4000,${currentLat},${currentLng});`,
    shelter: `node["amenity"="shelter"](around:3500,${currentLat},${currentLng});node["highway"="rest_area"](around:6000,${currentLat},${currentLng});`
  };

  speakJapanese(`近くの${labels[type]}を探していますね。`);

  try {
    const query = `[out:json][timeout:12];(${tagMap[type]});out center 10;`;
    const res = await fetchWithRetry("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: query
    }, 1, 9000);
    const data = await res.json();

    poiMarkers.forEach(m => m.remove());
    poiMarkers = [];

    const elements = (data.elements || []).map(el => ({
      ...el,
      lat: el.lat || (el.center && el.center.lat),
      lon: el.lon || (el.center && el.center.lon)
    })).filter(el => el.lat && el.lon);

    if (elements.length === 0) {
      speakJapanese(`近くに${labels[type]}が見つかりませんでした。`);
      return;
    }

    elements.sort((a, b) =>
      haversineKm(currentLat, currentLng, a.lat, a.lon) - haversineKm(currentLat, currentLng, b.lat, b.lon)
    );

    elements.forEach(el => {
      const name = (el.tags && el.tags.name) ? el.tags.name : labels[type];
      const m = new maplibregl.Marker({ color: type === "motorcycle_parking" ? "#00b0ff" : "#ffab00" })
        .setLngLat([el.lon, el.lat])
        .setPopup(new maplibregl.Popup().setHTML(`<b>${icons[type]} ${name}</b>`))
        .addTo(map);
      poiMarkers.push(m);
    });

    const nearest = elements[0];
    const nearestName = (nearest.tags && nearest.tags.name) ? nearest.tags.name : labels[type];

    if (setAsWaypoint && isRouteActive && activeDestCoord) {
      waypointsList.unshift({ name: nearestName, lat: nearest.lat, lng: nearest.lon });
      renderWaypointsStrip();
      speakJapanese(`一番近い${nearestName}を経由地に追加しました。`);
      searchAndRoute(true, true);
      return;
    }

    setAutoFollowState(false, true);
    map.easeTo({ center: [nearest.lon, nearest.lat], zoom: 15.5 });
    speakJapanese(`近くに${elements.length}件の${labels[type]}が見つかりました。一番近いのは${nearestName}です。`);
  } catch (e) {
    speakJapanese("スポット検索に失敗しました。通信状況を確認してください。");
  }
}

// ==========================================
// 21. マイガレージ（AI成長・設定・愛車メンテ・ルート保存＆GPX出力・履歴）
// ==========================================
function openGarageModal(tab = "ai") {
  switchGarageTab(tab);
  updateAiGrowthUI();
  loadPcServerUrl();
  syncSettingsSlidersUI();
  updateVehicleUI();
  renderSavedRoutes();
  renderFavorites();
  renderHistory();
  renderBadges();
  updateLiveStatsUI();
  document.getElementById("garageModal").classList.add("open");
}

function switchGarageTab(tab) {
  ["ai", "settings", "vehicle", "fav", "log"].forEach(t => {
    const cap = t.charAt(0).toUpperCase() + t.slice(1);
    const btn = document.getElementById(`tabBtn${cap}`);
    const pane = document.getElementById(`pane${cap}`);
    if (btn) btn.classList.toggle("active", t === tab);
    if (pane) pane.classList.toggle("active", t === tab);
  });
}

function saveCurrentRoutePreset() {
  if (!activeDestName || !activeDestCoord) {
    alert("保存するルートが設定されていません。先に目的地を検索してください。");
    return;
  }
  savedRoutes.unshift({
    title: `${activeDestName}${waypointsList.length ? ` (経由${waypointsList.length}件)` : ""}`,
    destName: activeDestName,
    destCoord: activeDestCoord,
    waypoints: [...waypointsList],
    policy: routePolicy,
    savedAt: new Date().toLocaleDateString("ja-JP")
  });
  localStorage.setItem("apex_saved_routes", JSON.stringify(savedRoutes.slice(0, 20)));
  renderSavedRoutes();
  speakJapanese(`「${activeDestName}」へのツーリングルートを保存しました。`);
}

function renderSavedRoutes() {
  const box = document.getElementById("savedRoutesContainer");
  if (!box) return;
  if (savedRoutes.length === 0) {
    box.innerHTML = `<div style="color:#94a3b8;font-size:11.5px;">保存済みルートはまだありません（案内中に保存可能）</div>`;
    return;
  }
  box.innerHTML = savedRoutes.map((r, idx) => `
    <div class="fav-item">
      <div class="fav-name">🛣️ ${r.title} <small style="color:#94a3b8;">(${r.savedAt})</small></div>
      <div class="fav-actions">
        <button class="mini-go-btn" onclick="loadSavedRoutePreset(${idx})">読込</button>
        <button class="mini-del-btn" onclick="deleteSavedRoutePreset(${idx})">削除</button>
      </div>
    </div>
  `).join("");
}

function loadSavedRoutePreset(idx) {
  const r = savedRoutes[idx];
  if (!r) return;
  closeModals();
  activeDestName = r.destName;
  activeDestCoord = r.destCoord;
  waypointsList = [...(r.waypoints || [])];
  routePolicy = r.policy || "major";
  document.getElementById("destInput").value = r.destName;
  renderWaypointsStrip();
  searchAndRoute(false, true);
}

function deleteSavedRoutePreset(idx) {
  savedRoutes.splice(idx, 1);
  localStorage.setItem("apex_saved_routes", JSON.stringify(savedRoutes));
  renderSavedRoutes();
}

function exportCurrentRouteGPX() {
  if (!routeCoordinates || routeCoordinates.length < 2) {
    alert("書き出すルートがありません。先にルートを検索してください。");
    return;
  }
  const trkpts = routeCoordinates
    .map(c => `      <trkpt lat="${c[1]}" lon="${c[0]}"></trkpt>`)
    .join("\n");
  const gpxXml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="あなせナビ" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${activeDestName || "ANASE_NAVI_ROUTE"}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

  const blob = new Blob([gpxXml], { type: "application/gpx+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `anase_navi_${(activeDestName || "route").replace(/\s+/g, "_")}.gpx`;
  a.click();
  URL.revokeObjectURL(url);
  showVoiceToast("📤 GPXファイルを書き出しました", 3000);
}

function renderFavorites() {
  const box = document.getElementById("favListContainer");
  if (favoriteSpots.length === 0) {
    box.innerHTML = `<div style="color:#94a3b8;font-size:12px;">登録スポットはまだありません</div>`;
    return;
  }
  box.innerHTML = favoriteSpots.map((name, idx) => `
    <div class="fav-item">
      <div class="fav-name">📍 ${name}</div>
      <div class="fav-actions">
        <button class="mini-go-btn" onclick="goToFavorite(${idx})">出発</button>
        <button class="mini-wp-btn" onclick="addFavoriteAsWaypoint(${idx})">＋経由</button>
        <button class="mini-del-btn" onclick="deleteFavorite(${idx})">削除</button>
      </div>
    </div>
  `).join("");
}

function addFavoriteSpot() {
  const input = document.getElementById("newFavInput");
  const val = input.value.trim();
  if (!val) return;
  favoriteSpots.unshift(val);
  localStorage.setItem("apex_favs", JSON.stringify(favoriteSpots));
  input.value = "";
  renderFavorites();
}

function deleteFavorite(idx) {
  favoriteSpots.splice(idx, 1);
  localStorage.setItem("apex_favs", JSON.stringify(favoriteSpots));
  renderFavorites();
}

function goToFavorite(idx) {
  const spot = favoriteSpots[idx];
  closeModals();
  document.getElementById("destInput").value = spot;
  searchAndRoute();
}

async function addFavoriteAsWaypoint(idx) {
  const spot = favoriteSpots[idx];
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(spot)}&limit=1&accept-language=ja`;
    const res = await fetchWithRetry(url);
    const data = await res.json();
    if (data && data.length > 0) {
      closeModals();
      addWaypointItem(spot, parseFloat(data[0].lat), parseFloat(data[0].lon));
    }
  } catch (e) {}
}

function updateLiveStatsUI() {
  const elapsedMin = Math.floor((Date.now() - rideStartTime) / 60000);
  const hh = String(Math.floor(elapsedMin / 60)).padStart(2, "0");
  const mm = String(elapsedMin % 60).padStart(2, "0");
  document.getElementById("statDist").textContent = `${totalDistanceKm.toFixed(1)} km`;
  document.getElementById("statTime").textContent = `${hh}:${mm}`;
  document.getElementById("statMaxSpeed").textContent = `${maxSpeedKmh} km/h`;
  document.getElementById("statMaxLean").textContent = `L${maxLeanLeft}° / R${maxLeanRight}°`;
}

function saveCurrentRideHistory() {
  const now = new Date();
  const dateStr = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  rideHistory.unshift({
    date: dateStr,
    dest: activeDestName || "フリーツーリング",
    dist: totalDistanceKm.toFixed(1),
    maxSpeed: maxSpeedKmh,
    maxLean: `L${maxLeanLeft}°/R${maxLeanRight}°`
  });
  localStorage.setItem("apex_history", JSON.stringify(rideHistory.slice(0, 30)));
  renderHistory();
  speakJapanese("今回の走行ログをマイガレージに保存しました。");
}

function renderHistory() {
  const box = document.getElementById("historyListContainer");
  if (rideHistory.length === 0) {
    box.innerHTML = `<div style="color:#94a3b8;font-size:12px;">保存された履歴はまだありません</div>`;
    return;
  }
  box.innerHTML = rideHistory.map(h => `
    <div class="hist-item">
      <div class="hist-date">${h.date} ・ ${h.dest}</div>
      <div class="hist-meta">距離: ${h.dist}km / 最高速: ${h.maxSpeed}km/h / 最大バンク: ${h.maxLean}</div>
    </div>
  `).join("");
}

function renderBadges() {
  const box = document.getElementById("badgeGridContainer");
  box.innerHTML = RIDER_BADGES.map(b => {
    const isUnlocked = Boolean(unlockedBadges[b.id]);
    return `
      <div class="badge-card ${isUnlocked ? "unlocked" : ""}">
        <div class="badge-icon">${b.icon}</div>
        <div class="badge-title">${b.title}</div>
        <div class="badge-desc">${b.desc}</div>
      </div>
    `;
  }).join("");
}

function resetTripLog() {
  totalDistanceKm = 0;
  maxSpeedKmh = 0;
  maxLeanLeft = 0;
  maxLeanRight = 0;
  rideStartTime = Date.now();
  trackCoords = [[currentLng, currentLat]];
  ensureRouteAndTrackLayers();
  updateLiveStatsUI();
}

// ==========================================
// 22. 実GPS・縦横自動対応バンク角ジャイロ・画面スリープ防止
// ==========================================
let gyroListenerActive = false;
let rawCurrentLeanDeg = 0;
let leanZeroOffsetDeg = 0;

async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
  } catch (e) {}
}

function getScreenOrientationAngle() {
  if (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === "number") {
    return window.screen.orientation.angle;
  }
  if (typeof window.orientation === "number") {
    return window.orientation;
  }
  return window.innerWidth > window.innerHeight ? 90 : 0;
}

function enableGyroSensors() {
  if (gyroListenerActive) return;
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    DeviceOrientationEvent.requestPermission().then(state => {
      if (state === "granted") startOrientationListener();
    }).catch(() => {});
  } else {
    startOrientationListener();
  }
}

function calibrateAndEnableGyro() {
  enableGyroSensors();
  leanZeroOffsetDeg = rawCurrentLeanDeg;
  showVoiceToast("📐 現在の取り付け角度をバンク角 0° に補正しました", 2500);
}

function startOrientationListener() {
  if (gyroListenerActive) return;
  gyroListenerActive = true;

  window.addEventListener("deviceorientation", (e) => {
    if (e.gamma === null || e.beta === null) return;

    const angle = getScreenOrientationAngle();
    let rawRoll = 0;

    if (angle === 90) {
      rawRoll = e.beta;
    } else if (angle === 270 || angle === -90) {
      rawRoll = -e.beta;
    } else if (angle === 180) {
      rawRoll = -e.gamma;
    } else {
      rawRoll = e.gamma;
    }

    rawCurrentLeanDeg = rawRoll;
    const calibratedLean = Math.round(rawRoll - leanZeroOffsetDeg);
    const absLean = Math.min(60, Math.abs(calibratedLean));
    const dir = calibratedLean < -2 ? "L" : calibratedLean > 2 ? "R" : "";

    if (calibratedLean < -2 && absLean > maxLeanLeft) maxLeanLeft = absLean;
    if (calibratedLean > 2 && absLean > maxLeanRight) maxLeanRight = absLean;
    if (absLean >= 25) unlockBadge("corner_25");

    const valEl = document.getElementById("leanVal");
    const maxEl = document.getElementById("leanMax");
    if (valEl) valEl.textContent = `${dir}${absLean}°`;
    if (maxEl) maxEl.textContent = `(L${maxLeanLeft}/R${maxLeanRight})`;
  });
}

function toggleGPS() {
  if (isSimActive) stopSimulationMode();

  if (!("geolocation" in navigator)) {
    alert("このブラウザはGPSに対応していません。");
    return;
  }

  if (isGpsActive) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    isGpsActive = false;
    isHighwaySpeedMode = false;
    document.getElementById("gpsToggleBtn").classList.remove("active");
    document.getElementById("gpsBtnLabel").textContent = "実車GPS: 待機中";
    document.getElementById("gpsBtnSub").textContent = "タップで測位開始";
    const dot = document.getElementById("gpsDot");
    if (dot) dot.className = "gps-status-dot";
    const txt = document.getElementById("gpsStatusText");
    if (txt) txt.textContent = "GPS停止中";
    return;
  }

  requestWakeLock();
  enableGyroSensors();
  if (navConfig.btKeepAlive) startBluetoothKeepAlive();
  setAutoFollowState(true, false);

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      isGpsActive = true;
      unlockBadge("first_gps");
      const { latitude, longitude, speed, heading, altitude, accuracy } = pos.coords;
      const kmh = speed !== null && speed >= 0 ? speed * 3.6 : 0;

      processPositionUpdate({
        latitude,
        longitude,
        speedKmh: kmh,
        headingDeg: (heading !== null && !isNaN(heading) && speed > 1.2) ? heading : null,
        altitudeM: altitude,
        accuracyM: accuracy || 10
      });
    },
    () => {
      const txt = document.getElementById("gpsStatusText");
      if (txt) txt.textContent = "GPS未許可";
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
  );
}

// ==========================================
// 23. ユーティリティ・デモ・モーダル・画面回転制御
// ==========================================
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calcBearing(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const demoScenarios = [
  {
    icon: "↱",
    turnWord: "右折",
    turnAction: "右折",
    laneAction: "落ち着いて一番右の車線へ",
    landmarkPhrase: "【デモ】2つほど先の信号を右折",
    dist: "500m",
    initialDistM: 500,
    headline: "今のうちに一番右の車線へ寄りましょう",
    cardClass: "highlight-green",
    location: null,
    lanes: [{ text: "↑", state: "" }, { text: "↑", state: "" }, { text: "↱ 右折", state: "recommended" }],
    voice: "2つほど先の信号を右折です。今のうちに落ち着いて一番右の車線へ寄っておきましょう。"
  },
  {
    icon: "↰",
    turnWord: "左折",
    turnAction: "左折",
    laneAction: "路駐を避けて真ん中車線をキープ",
    landmarkPhrase: "【デモ】次の信号を左折 (路駐警戒)",
    dist: "220m",
    initialDistM: 220,
    headline: "路駐注意！真ん中キープ後、直前で左へ",
    cardClass: "highlight-amber",
    location: null,
    lanes: [{ text: "⚠️ 路駐", state: "parked-warn" }, { text: "↑ キープ", state: "recommended" }, { text: "↑", state: "" }],
    voice: "次の信号を左折しますが、左車線に路上駐車があります。直前まで真ん中を走ると安心です。"
  },
  {
    icon: "🌀",
    turnWord: "急カーブ",
    turnAction: "急カーブ",
    laneAction: "手前の直線で十分に減速",
    landmarkPhrase: "【デモ】まもなくこの先に急カーブ",
    dist: "140m",
    initialDistM: 140,
    headline: "急カーブ！手前の直線でゆっくり減速",
    cardClass: "highlight-red",
    location: null,
    lanes: [{ text: "⚠️ 減速", state: "curve-warn" }, { text: "🌀 急カーブ", state: "curve-warn" }, { text: "⚠️ 減速", state: "curve-warn" }],
    voice: "まもなくこの先に急カーブがあります。カーブに入る前の直線でしっかりスピードを落としておきましょう。"
  }
];

function selectScenario(idx) {
  activeDestName = "";
  generatedSteps = demoScenarios;
  currentStepIdx = idx;
  activateNavModeUI();
  applyGeneratedStep(idx, true);
}

const bikeClasses = ["中型 (400cc)", "大型 (750cc+)", "原付二種 (125cc)"];
let bikeClassIdx = 0;
function cycleBikeClass() {
  bikeClassIdx = (bikeClassIdx + 1) % bikeClasses.length;
  const label = bikeClasses[bikeClassIdx];
  document.getElementById("bikeClassLabel").textContent = label;
  const msg = bikeClassIdx === 2
    ? "原付二種モードに切り替えました。高速道路と自動車専用道を自動で回避します。"
    : `${label}モードに設定しました。`;
  showVoiceToast(`🏍️ ${msg}`, 2800);
  speakJapanese(msg);

  if (isRouteActive && (document.getElementById("destInput").value.trim() || activeDestCoord)) {
    searchAndRoute(false, Boolean(activeDestCoord));
  }
}

function openSosModal() {
  document.getElementById("sosCoordDesc").textContent =
    `現在地座標: ${currentLat.toFixed(5)}, ${currentLng.toFixed(5)}\nGoogleマップのピンリンクをコピーして救援依頼を送れます。`;
  document.getElementById("sosModal").classList.add("open");
}

async function shareEmergencyLocation() {
  const mapsUrl = `https://maps.google.com/?q=${currentLat},${currentLng}`;
  const text = `【あなせナビ 緊急SOS】現在地でトラブルが発生しました。位置情報はこちらです: ${mapsUrl}`;
  if (navigator.share) {
    try { await navigator.share({ title: "緊急位置情報", text }); return; } catch (e) {}
  }
  await navigator.clipboard.writeText(text);
  alert("現在地のGoogleマップURLをコピーしました！LINEやSMSに貼り付けて送信してください。");
}

function closeModals() {
  document.getElementById("garageModal").classList.remove("open");
  document.getElementById("sosModal").classList.remove("open");
}

function handleViewportResize() {
  leanZeroOffsetDeg = rawCurrentLeanDeg;
  setTimeout(() => {
    if (map) {
      map.resize();
      if (autoFollow) {
        map.jumpTo({ center: [currentLng, currentLat] });
      }
    }
  }, 150);
}

window.addEventListener("resize", handleViewportResize);
window.addEventListener("orientationchange", handleViewportResize);

// ==========================================
// 24. 初期起動処理
// ==========================================
resetToStandbyMode();
syncThemeButtonsUI();
syncAiPersonaUI();
syncSettingsSlidersUI();
updateVehicleUI();
updateAiGrowthUI();
loadPcServerUrl();
setAutoFollowState(true, false);
fetchRealWeather(currentLat, currentLng, "横浜・みなとみらい付近");

window.addEventListener("load", () => {
  let done = false;
  try { done = localStorage.getItem("apex_navi_tut_done") === "1"; } catch (e) {}
  if (!done) openTutorial(0);
});