(() => {
  if (window.__geminiAutoListenLoaded) return;
  window.__geminiAutoListenLoaded = true;

  console.log("[Gemini Auto-Listen v8] Initialized");

  let isPaused = false;
  let lastSpokenTurn = null;
  let wasGenerating = false;

  // --- Floating Control Bar (Positioned top-right, clear of bottom send/mic bar) ---
  const bar = document.createElement("div");
  bar.id = "gemini-auto-listen-bar";
  Object.assign(bar.style, {
    position: "fixed",
    top: "76px",
    right: "24px",
    zIndex: "999999",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 12px",
    borderRadius: "999px",
    backgroundColor: "rgba(30, 31, 34, 0.92)",
    color: "#e3e3e3",
    border: "1px solid rgba(255, 255, 255, 0.16)",
    boxShadow: "0 4px 14px rgba(0, 0, 0, 0.35)",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    backdropFilter: "blur(6px)"
  });

  const btnStyle = {
    border: "none",
    borderRadius: "999px",
    padding: "5px 12px",
    fontSize: "12px",
    fontWeight: "600",
    cursor: "pointer",
    transition: "opacity 0.15s ease"
  };

  const pauseBtn = document.createElement("button");
  pauseBtn.textContent = "Pause (Alt+Space)";
  Object.assign(pauseBtn.style, btnStyle, {
    backgroundColor: "#a8c7fa",
    color: "#062e6f"
  });

  const stopBtn = document.createElement("button");
  stopBtn.textContent = "Stop (Esc)";
  Object.assign(stopBtn.style, btnStyle, {
    backgroundColor: "#f2b8b5",
    color: "#601410"
  });

  bar.appendChild(pauseBtn);
  bar.appendChild(stopBtn);
  document.body.appendChild(bar);

  function getActiveAudioElements() {
    return Array.from(document.querySelectorAll("audio, video")).filter(
      (el) => el.src || el.currentSrc
    );
  }

  function togglePause() {
    const media = getActiveAudioElements();
    if (!isPaused) {
      media.forEach((el) => {
        if (!el.paused) el.pause();
      });
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.pause();
      }
      isPaused = true;
      pauseBtn.textContent = "Resume (Alt+Space)";
      pauseBtn.style.backgroundColor = "#c4eed0";
      pauseBtn.style.color = "#072711";
      console.log("[Gemini Auto-Listen v8] Playback paused");
    } else {
      media.forEach((el) => {
        if (el.paused && el.currentTime > 0 && !el.ended) {
          el.play().catch(() => {});
        }
      });
      if (window.speechSynthesis && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      isPaused = false;
      pauseBtn.textContent = "Pause (Alt+Space)";
      pauseBtn.style.backgroundColor = "#a8c7fa";
      pauseBtn.style.color = "#062e6f";
      console.log("[Gemini Auto-Listen v8] Playback resumed");
    }
  }

  function stopPlayback() {
    const media = getActiveAudioElements();
    media.forEach((el) => {
      el.pause();
      el.currentTime = 0;
    });
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    const nativeStop = document.querySelector(
      'button[aria-label*="Stop listening"], button[aria-label*="Pause"]'
    );
    if (nativeStop) nativeStop.click();

    isPaused = false;
    pauseBtn.textContent = "Pause (Alt+Space)";
    pauseBtn.style.backgroundColor = "#a8c7fa";
    pauseBtn.style.color = "#062e6f";
    console.log("[Gemini Auto-Listen v8] Playback stopped");
  }

  pauseBtn.addEventListener("click", togglePause);
  stopBtn.addEventListener("click", stopPlayback);

  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "Space") {
      e.preventDefault();
      togglePause();
    } else if (e.key === "Escape") {
      stopPlayback();
    }
  });

  // --- Auto-Listen Trigger on Response Completion ---
  function isGenerating() {
    return Boolean(
      document.querySelector(
        'button[aria-label*="Stop generating"], button[aria-label*="Stop response"], .stop-icon'
      )
    );
  }

  function clickElement(el) {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
  }

  function triggerLatestListen() {
    const turns = document.querySelectorAll("model-response, .model-response-text");
    if (!turns.length) return;

    const latestTurn = turns[turns.length - 1];
    if (latestTurn === lastSpokenTurn) return;

    const container = latestTurn.closest("model-response") || latestTurn.parentElement;
    if (!container) return;

    const directListen = container.querySelector('button[aria-label*="Listen"]');
    if (directListen) {
      lastSpokenTurn = latestTurn;
      isPaused = false;
      clickElement(directListen);
      console.log("[Gemini Auto-Listen v8] Clicked direct Listen button");
      return;
    }

    const moreBtn = container.querySelector(
      'button[aria-label*="More"], button[aria-label*="more"]'
    );
    if (!moreBtn) return;

    lastSpokenTurn = latestTurn;
    isPaused = false;
    clickElement(moreBtn);

    setTimeout(() => {
      const items = Array.from(
        document.querySelectorAll('[role="menuitem"], button, span')
      );
      const listenItem = items.find(
        (el) => el.textContent && el.textContent.trim() === "Listen"
      );
      if (listenItem) {
        clickElement(listenItem.closest("button, [role='menuitem']") || listenItem);
        console.log("[Gemini Auto-Listen v8] Clicked Listen from More menu");
      }
    }, 350);
  }

  setInterval(() => {
    const generatingNow = isGenerating();
    if (wasGenerating && !generatingNow) {
      setTimeout(triggerLatestListen, 600);
    }
    wasGenerating = generatingNow;
  }, 400);
})();
