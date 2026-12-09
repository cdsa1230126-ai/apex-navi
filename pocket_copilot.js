(function () {
  "use strict";

  let wakeLockSentinel = null;
  let isPocketMode = false;
  let holdTimer = null;
  let holdAnimFrame = null;
  let lastSpokenText = "";
  let lastSpokenAt = 0;

  // 1. 自動スリープ防止（Screen Wake Lock API）
  async function enableWakeLock() {
    if (!("wakeLock" in navigator)) {
      updateWakeStatus("スリープ防止: ブラウザ非対応（iOS設定で制御）");
      return;
    }
    try {
      wakeLockSentinel = await navigator.wakeLock.request("screen");
      updateWakeStatus("スリープ防止: 有効（画面ロックを自動ブロック中）");
      wakeLockSentinel.addEventListener("release", () => {
        updateWakeStatus("スリープ防止: 待機中");
      });
    } catch (err) {
      updateWakeStatus("スリープ防止: タップ後に有効化されます");
    }
  }

  async function releaseWakeLock() {
    if (wakeLockSentinel) {
      try {
        await wakeLockSentinel.release();
      } catch (_) {}
      wakeLockSentinel = null;
    }
    updateWakeStatus("スリープ防止: オフ");
  }

  function updateWakeStatus(text) {
    const el = document.getElementById("pocketWakeStatus");
    if (el) el.textContent = text;
  }

  // バックグラウンド復帰時にスリープ防止を自動再取得
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isPocketMode) {
      enableWakeLock();
    }
  });

  // 2. 音声案内ブラッシュアップ（スマートモニター併用向け視覚補完＋視覚フラッシュ）
  function enhanceGuidanceText(rawText) {
    if (!rawText) return "";
    let text = String(rawText).trim();

    // 数字＋m を聞き取りやすい自然な日本語表現へ整形
    text = text.replace(/(\d+)m/g, "およそ$1メートル");

    // 重要キーワードの前に一拍（読点）を入れてインカムの風切り音でも聞き取りやすくする
    text = text
      .replace(/右折/g, "、右折")
      .replace(/左折/g, "、左折")
      .replace(/路駐注意/g, "、左側に路上駐車の注意があります")
      .replace(/急カーブ/g, "、この先急カーブです、速度を落としてください");

    return text;
  }

  function flashGuidanceCard() {
    const card = document.querySelector(".guidance-card");
    if (!card) return;
    card.classList.add("voice-speaking-flash");
    setTimeout(() => card.classList.remove("voice-speaking-flash"), 1600);
  }

  function hookSpeechSynthesis() {
    if (!("speechSynthesis" in window)) return;
    const origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);

    window.speechSynthesis.speak = function (utterance) {
      if (utterance && utterance.text) {
        const enhanced = enhanceGuidanceText(utterance.text);
        const now = Date.now();
        // 4秒以内の同一文言の重複発話を防止
        if (enhanced === lastSpokenText && now - lastSpokenAt < 4000) {
          return;
        }
        lastSpokenText = enhanced;
        lastSpokenAt = now;
        utterance.text = enhanced;
        utterance.rate = utterance.rate || 0.96; // ヘルメット内でも聞き取りやすい速度

        const cueEl = document.getElementById("pocketNextCue");
        if (cueEl) cueEl.textContent = `🎧 最新案内: ${enhanced}`;
        flashGuidanceCard();
      }
      return origSpeak(utterance);
    };
  }

  // 出発時の全体ルート読み上げサマリー
  function announceRouteOverview() {
    if (!("speechSynthesis" in window)) return;
    const headline = document.querySelector(".action-headline")?.textContent?.trim();
    const eta = document.querySelector(".eta-pill")?.textContent?.trim();
    if (!headline) return;

    const summary = `案内を開始します。${eta ? eta + "の予定です。" : ""}最初の案内は、${headline}、です。スマートモニターで地図を確認しながら安全運転でいきましょう。`;
    const u = new SpeechSynthesisUtterance(summary);
    u.lang = "ja-JP";
    u.rate = 0.96;
    window.speechSynthesis.speak(u);
  }

  // 3. ポケット省電力モード UI の生成と制御
  function mountPocketUI() {
    if (document.getElementById("pocketBlackoutOverlay")) return;

    // 右上の起動ピルボタン
    const fab = document.createElement("button");
    fab.type = "button";
    fab.className = "pocket-mode-fab";
    fab.id = "pocketModeFab";
    fab.innerHTML = "🌙 ポケット省電力";
    fab.addEventListener("click", () => enterPocketMode(true));
    document.body.appendChild(fab);

    // 漆黒オーバーレイ画面
    const overlay = document.createElement("div");
    overlay.className = "pocket-blackout-overlay";
    overlay.id = "pocketBlackoutOverlay";
    overlay.innerHTML = `
      <div class="pocket-top-status">
        <div class="pocket-pill">● デイトナモニター連携・音声ガイド稼働中</div>
        <div class="pocket-wake-status" id="pocketWakeStatus">スリープ防止: 準備中</div>
      </div>

      <div class="pocket-center-info">
        <div class="pocket-next-cue" id="pocketNextCue">🎧 音声ガイド待機中（地図描画を停止して発熱を抑えています）</div>
        <div class="pocket-sub-note">
          有機EL画面を黒表示にしてバッテリー消費と熱暴走を防いでいます。<br>
          iPhoneの画面明るさを最小にして通気性のよい場所へ収納してください。
        </div>
      </div>

      <div class="pocket-unlock-area">
        <button type="button" class="pocket-test-voice-btn" id="pocketVoiceRepeatBtn">🔊 直前の音声ガイドをもう一度聞く</button>
        <button type="button" class="pocket-hold-btn" id="pocketHoldUnlockBtn">
          <span class="pocket-hold-fill" id="pocketHoldFill"></span>
          🔓 1.5秒長押しで通常画面に戻る
        </button>
      </div>
    `;
    document.body.appendChild(overlay);

    // 音声リピートボタン
    document.getElementById("pocketVoiceRepeatBtn").addEventListener("click", () => {
      const msg = lastSpokenText || "音声ガイドは正常に稼働しています。スマートモニターで地図を確認してください。";
      const u = new SpeechSynthesisUtterance(msg);
      u.lang = "ja-JP";
      window.speechSynthesis.speak(u);
    });

    // 誤操作防止の長押し解除ロジック
    const holdBtn = document.getElementById("pocketHoldUnlockBtn");
    const holdFill = document.getElementById("pocketHoldFill");
    const HOLD_MS = 1500;

    function startHold(e) {
      e.preventDefault();
      const start = performance.now();
      function tick(now) {
        const pct = Math.min(100, ((now - start) / HOLD_MS) * 100);
        holdFill.style.width = pct + "%";
        if (pct >= 100) {
          exitPocketMode();
        } else {
          holdAnimFrame = requestAnimationFrame(tick);
        }
      }
      holdAnimFrame = requestAnimationFrame(tick);
    }

    function cancelHold() {
      if (holdAnimFrame) cancelAnimationFrame(holdAnimFrame);
      holdFill.style.width = "0%";
    }

    holdBtn.addEventListener("touchstart", startHold, { passive: false });
    holdBtn.addEventListener("mousedown", startHold);
    holdBtn.addEventListener("touchend", cancelHold);
    holdBtn.addEventListener("touchcancel", cancelHold);
    holdBtn.addEventListener("mouseup", cancelHold);
    holdBtn.addEventListener("mouseleave", cancelHold);

    // 「出発」ボタン押下時に自動でスリープ防止＆ルート概要読み上げを連動
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("#routeGoBtn, .route-go-btn, .dock-btn-primary");
      if (!btn) return;
      if (btn.classList.contains("end-nav-mode")) {
        exitPocketMode();
        releaseWakeLock();
      } else {
        enableWakeLock();
        setTimeout(announceRouteOverview, 900);
      }
    });
  }

  function enterPocketMode(speakNotice) {
    isPocketMode = true;
    document.body.classList.add("anase-pocket-active");
    document.getElementById("pocketBlackoutOverlay")?.classList.add("active");
    enableWakeLock();

    if (speakNotice && "speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance("ポケット省電力モードに切り替えました。地図描画を停止し、音声ガイドのみで案内します。");
      u.lang = "ja-JP";
      window.speechSynthesis.speak(u);
    }
  }

  function exitPocketMode() {
    isPocketMode = false;
    document.body.classList.remove("anase-pocket-active");
    document.getElementById("pocketBlackoutOverlay")?.classList.remove("active");
  }

  window.addEventListener("DOMContentLoaded", () => {
    hookSpeechSynthesis();
    mountPocketUI();
  });
})();