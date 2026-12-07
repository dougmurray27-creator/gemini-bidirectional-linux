(() => {
  const VERSION = "9.5";
  if (window.__geminiAutoListenLoaded === VERSION) return;
  window.__geminiAutoListenLoaded = VERSION;

  const BRIDGE_URL = "http://127.0.0.1:8765";
  const STORAGE_KEY = "gemini_auto_listen_state_v95";

  const defaultState = {
    autoListen: true,
    autoTalk: true,
    autoSend: true,
    bridgeEnabled: true,
    barTop: "76px",
    barRight: "24px",
    barLeft: ""
  };

  let state = { ...defaultState };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    state = { ...defaultState, ...saved };
  } catch (_) {}

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  let wasGenerating = false;
  let lastSpokenHash = "";
  let lastExecHash = "";
  let lastVoiceInputText = "";
  let bridgeOnline = false;
  let pendingExecCommand = null;

  let settleTimer = null;
  let micRearmTimer = null;
  let ttsFallbackTimer = null;
  let autoSendTimer = null;

  // --- Timestamp Helper (24-Hour PST) ---
  function getPstTimestamp() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).formatToParts(now);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second} PST`;
  }

  // --- Draggable Floating Control Bar ---
  function createControlBar() {
    const existing = document.getElementById("gemini-auto-listen-bar");
    if (existing) existing.remove();

    const bar = document.createElement("div");
    bar.id = "gemini-auto-listen-bar";
    Object.assign(bar.style, {
      position: "fixed",
      top: state.barTop || "76px",
      right: state.barLeft ? "auto" : (state.barRight || "24px"),
      left: state.barLeft || "auto",
      zIndex: "999999",
      display: "flex",
      flexWrap: "wrap",
      gap: "6px",
      padding: "6px 10px",
      borderRadius: "999px",
      background: "rgba(20, 22, 27, 0.94)",
      color: "#fff",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "12px",
      boxShadow: "0 4px 16px rgba(0,0,0,0.38)",
      alignItems: "center",
      cursor: "grab",
      userSelect: "none",
      border: "1px solid rgba(255,255,255,0.12)"
    });

    const mkBtn = (id, text) => {
      const btn = document.createElement("button");
      btn.id = id;
      btn.textContent = text;
      Object.assign(btn.style, {
        border: "none",
        borderRadius: "999px",
        padding: "4px 9px",
        cursor: "pointer",
        fontSize: "11.5px",
        fontWeight: "600",
        background: "#2d3139",
        color: "#fff",
        transition: "background 0.15s ease"
      });
      return btn;
    };

    const grip = document.createElement("span");
    grip.textContent = "⠿";
    grip.title = "Drag toolbar";
    grip.style.opacity = "0.6";
    grip.style.padding = "0 2px";

    const listenBtn = mkBtn("gal-btn-listen", "");
    const talkBtn = mkBtn("gal-btn-talk", "");
    const sendBtn = mkBtn("gal-btn-send", "");
    const pauseBtn = mkBtn("gal-btn-pause", "Pause");
    const stopBtn = mkBtn("gal-btn-stop", "Stop");
    const clearBtn = mkBtn("gal-btn-clear", "Clear");
    const bridgeBadge = mkBtn("gal-btn-bridge", "Bridge: ...");

    function refreshButtons() {
      listenBtn.textContent = state.autoListen ? "Auto-Listen: ON" : "Auto-Listen: OFF";
      listenBtn.style.background = state.autoListen ? "#1a73e8" : "#3c4043";

      talkBtn.textContent = state.autoTalk ? "Auto-Talk: ON" : "Auto-Talk: OFF";
      talkBtn.style.background = state.autoTalk ? "#188038" : "#3c4043";

      sendBtn.textContent = state.autoSend ? "Auto-Send: ON" : "Auto-Send: OFF";
      sendBtn.style.background = state.autoSend ? "#0b8043" : "#3c4043";

      bridgeBadge.textContent = !state.bridgeEnabled
        ? "Bridge: OFF"
        : bridgeOnline
          ? "Bridge: ON"
          : "Bridge: Offline";
      bridgeBadge.style.background = !state.bridgeEnabled
        ? "#3c4043"
        : bridgeOnline
          ? "#137333"
          : "#8c1d18";
    }

    listenBtn.onclick = (e) => {
      e.stopPropagation();
      state.autoListen = !state.autoListen;
      saveState();
      refreshButtons();
    };

    talkBtn.onclick = (e) => {
      e.stopPropagation();
      state.autoTalk = !state.autoTalk;
      saveState();
      refreshButtons();
      if (state.autoTalk) armMicrophone();
    };

    sendBtn.onclick = (e) => {
      e.stopPropagation();
      state.autoSend = !state.autoSend;
      saveState();
      refreshButtons();
    };

    bridgeBadge.onclick = (e) => {
      e.stopPropagation();
      state.bridgeEnabled = !state.bridgeEnabled;
      saveState();
      refreshButtons();
      if (state.bridgeEnabled) checkBridgeHealth();
    };

    pauseBtn.onclick = (e) => {
      e.stopPropagation();
      togglePlayPause();
    };

    stopBtn.onclick = (e) => {
      e.stopPropagation();
      stopAllAudioAndMic();
    };

    clearBtn.onclick = (e) => {
      e.stopPropagation();
      clearComposerBox();
    };

    // Drag logic
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    bar.addEventListener("mousedown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      dragging = true;
      bar.style.cursor = "grabbing";
      const rect = bar.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
    });

    document.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const newLeft = Math.max(8, Math.min(window.innerWidth - bar.offsetWidth - 8, e.clientX - offsetX));
      const newTop = Math.max(8, Math.min(window.innerHeight - bar.offsetHeight - 8, e.clientY - offsetY));
      bar.style.left = `${newLeft}px`;
      bar.style.top = `${newTop}px`;
      bar.style.right = "auto";
      state.barLeft = `${newLeft}px`;
      state.barTop = `${newTop}px`;
      state.barRight = "";
    });

    document.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      bar.style.cursor = "grab";
      saveState();
    });

    bar.append(grip, listenBtn, talkBtn, sendBtn, pauseBtn, stopBtn, clearBtn, bridgeBadge);
    document.body.appendChild(bar);
    refreshButtons();
    window.__galRefreshBar = refreshButtons;
  }

  // --- DOM Helpers ---
  function getLatestResponseContainer() {
    const responses = document.querySelectorAll("model-response, .model-response-text, message-content");
    return responses.length ? responses[responses.length - 1] : null;
  }

  function isGenerating() {
    return Boolean(
      document.querySelector(
        'button[aria-label*="Stop generating" i], button[aria-label*="Stop response" i]'
      )
    );
  }

  function isSpeaking() {
    if (window.speechSynthesis && window.speechSynthesis.speaking) return true;
    const pauseButtons = document.querySelectorAll(
      'button[aria-label*="Pause" i], button[aria-label*="Stop listening" i], button[aria-label*="Stop speaking" i]'
    );
    return pauseButtons.length > 0;
  }

  function isMicActive() {
    const micBtn = findMicButton();
    if (!micBtn) return false;
    const label = (micBtn.getAttribute("aria-label") || "").toLowerCase();
    const pressed = micBtn.getAttribute("aria-pressed");
    return (
      pressed === "true" ||
      label.includes("stop") ||
      label.includes("listening") ||
      label.includes("mute")
    );
  }

  function findMicButton() {
    const buttons = Array.from(document.querySelectorAll("button"));
    return buttons.find((b) => {
      if (b.closest("#gemini-auto-listen-bar")) return false;
      const label = (b.getAttribute("aria-label") || "").toLowerCase();
      return label.includes("microphone") || label.includes("use mic") || label.includes("voice input");
    });
  }

  function findSendButton() {
    const buttons = Array.from(document.querySelectorAll("button"));
    return buttons.find((b) => {
      if (b.closest("#gemini-auto-listen-bar")) return false;
      const label = (b.getAttribute("aria-label") || "").toLowerCase();
      return (label.includes("send message") || label === "send") && !b.disabled;
    });
  }

  function getComposerElement() {
    return document.querySelector('div[contenteditable="true"][role="textbox"], textarea');
  }

  function clearComposerBox() {
    const box = getComposerElement();
    if (!box) return;
    box.focus();
    if (box.tagName === "TEXTAREA") {
      box.value = "";
    } else {
      box.innerHTML = "";
    }
    box.dispatchEvent(new Event("input", { bubbles: true }));
    lastVoiceInputText = "";
  }

  function armMicrophone() {
    if (!state.autoTalk || isGenerating() || isSpeaking() || isMicActive()) return;
    const mic = findMicButton();
    if (mic && !mic.disabled) {
      mic.click();
    }
  }

  function togglePlayPause() {
    const latest = getLatestResponseContainer() || document;
    const btns = Array.from(latest.querySelectorAll("button"));
    const target = btns.find((b) => {
      if (b.closest("#gemini-auto-listen-bar")) return false;
      const lbl = (b.getAttribute("aria-label") || "").toLowerCase();
      return lbl.includes("listen") || lbl.includes("pause");
    });
    if (target) target.click();
  }

  function stopAllAudioAndMic() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    const btns = Array.from(document.querySelectorAll("button"));
    btns.forEach((b) => {
      if (b.closest("#gemini-auto-listen-bar")) return;
      const lbl = (b.getAttribute("aria-label") || "").toLowerCase();
      if (lbl.includes("pause") || lbl.includes("stop listening") || lbl.includes("stop speaking")) {
        b.click();
      }
    });
    if (isMicActive()) {
      const mic = findMicButton();
      if (mic) mic.click();
    }
  }

  // --- TTS Playback & Mic Re-arming ---
  function triggerPlaybackOnLatest() {
    if (!state.autoListen) return;
    const latest = getLatestResponseContainer();
    if (!latest) return;

    const text = (latest.innerText || "").trim();
    if (!text) return;
    const hash = `${text.slice(0, 100)}::${text.length}`;
    if (hash === lastSpokenHash) return;
    lastSpokenHash = hash;

    // Scan for exec blocks in latest response only
    scanLatestForExecBlocks(latest);

    const listenBtn = Array.from(latest.querySelectorAll("button")).find((b) =>
      (b.getAttribute("aria-label") || "").toLowerCase().includes("listen")
    );

    if (listenBtn) {
      setTimeout(() => {
        listenBtn.click();
        if (state.autoTalk) {
          clearTimeout(ttsFallbackTimer);
          ttsFallbackTimer = setTimeout(() => {
            if (!isSpeaking()) armMicrophone();
          }, 1800);
        }
      }, 600);
    } else if (state.autoTalk) {
      clearTimeout(micRearmTimer);
      micRearmTimer = setTimeout(armMicrophone, 600);
    }
  }

  function scheduleStableCheck() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (!isGenerating()) {
        wasGenerating = false;
        triggerPlaybackOnLatest();
      }
    }, 600);
  }

  function evaluateTtsAndRearmMic() {
    if (state.autoTalk && !isGenerating() && !isSpeaking() && !isMicActive()) {
      const box = getComposerElement();
      const currentText = box ? (box.innerText || box.value || "").trim() : "";
      if (!currentText && !micRearmTimer) {
        micRearmTimer = setTimeout(() => {
          micRearmTimer = null;
          armMicrophone();
        }, 900);
      }
    }
  }

  // --- Voice Auto-Send & NATO Phonetic Bridge Confirmation ---
  function evaluateVoiceAutoSend() {
    const box = getComposerElement();
    if (!box) return;
    const rawText = (box.innerText || box.value || "").trim();

    if (!rawText) {
      lastVoiceInputText = "";
      clearTimeout(autoSendTimer);
      return;
    }

    // Check NATO phonetic "Bridge Confirm" trigger
    if (pendingExecCommand && /\b(bravo\s+charlie|bridge\s+confirm)\b/i.test(rawText)) {
      const cmdToRun = pendingExecCommand;
      pendingExecCommand = null;
      removeSecurityBanner();
      clearComposerBox();
      executeBridgeCommand(cmdToRun);
      return;
    }

    if (!state.autoSend || isGenerating() || isSpeaking()) return;

    if (rawText !== lastVoiceInputText) {
      lastVoiceInputText = rawText;
      clearTimeout(autoSendTimer);
      autoSendTimer = setTimeout(() => {
        const latestBox = getComposerElement();
        const finalText = latestBox ? (latestBox.innerText || latestBox.value || "").trim() : "";
        if (finalText && finalText === lastVoiceInputText && !isGenerating()) {
          const sendBtn = findSendButton();
          if (sendBtn) {
            lastVoiceInputText = "";
            sendBtn.click();
          }
        }
      }, 1600);
    }
  }

  // --- Local PTY Terminal Bridge & Security Banner ---
  async function checkBridgeHealth() {
    if (!state.bridgeEnabled) {
      bridgeOnline = false;
      if (window.__galRefreshBar) window.__galRefreshBar();
      return;
    }
    try {
      const res = await fetch(`${BRIDGE_URL}/health`, { method: "GET" });
      bridgeOnline = res.ok;
    } catch (_) {
      bridgeOnline = false;
    }
    if (window.__galRefreshBar) window.__galRefreshBar();
  }

  function scanLatestForExecBlocks(container) {
    if (!state.bridgeEnabled || !container) return;
    const codeBlocks = container.querySelectorAll("pre code");
    for (const block of codeBlocks) {
      const cls = (block.className || "").toLowerCase();
      if (!cls.includes("exec")) continue;
      const cmd = (block.innerText || "").trim();
      if (!cmd || cmd === lastExecHash) continue;
      lastExecHash = cmd;
      pendingExecCommand = cmd;
      showSecurityBanner(cmd);
      break;
    }
  }

  function removeSecurityBanner() {
    const old = document.getElementById("gal-security-banner");
    if (old) old.remove();
  }

  function showSecurityBanner(cmd) {
    removeSecurityBanner();
    const banner = document.createElement("div");
    banner.id = "gal-security-banner";
    Object.assign(banner.style, {
      position: "fixed",
      bottom: "96px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "999999",
      background: "#b31412",
      color: "#fff",
      padding: "12px 18px",
      borderRadius: "12px",
      boxShadow: "0 6px 24px rgba(0,0,0,0.45)",
      fontFamily: "system-ui, sans-serif",
      fontSize: "13px",
      maxWidth: "680px",
      width: "90%",
      border: "2px solid #f28b82"
    });

    const header = document.createElement("div");
    header.style.fontWeight = "700";
    header.style.marginBottom = "6px";
    header.textContent = `⚠ SECURITY HAZARD — TERMINAL BRIDGE COMMAND READY (${getPstTimestamp()})`;

    const pre = document.createElement("pre");
    pre.textContent = cmd;
    Object.assign(pre.style, {
      background: "rgba(0,0,0,0.35)",
      padding: "8px",
      borderRadius: "6px",
      margin: "6px 0 10px 0",
      whiteSpace: "pre-wrap",
      fontSize: "12px"
    });

    const hint = document.createElement("div");
    hint.textContent = 'Say "Bridge Confirm" (or "Bravo Charlie") or click Execute to run in local terminal:';
    hint.style.marginBottom = "8px";

    const btnRow = document.createElement("div");
    btnRow.style.display = "flex";
    btnRow.style.gap = "8px";

    const runBtn = document.createElement("button");
    runBtn.textContent = "Execute Command";
    Object.assign(runBtn.style, {
      background: "#fff",
      color: "#b31412",
      border: "none",
      borderRadius: "6px",
      padding: "6px 12px",
      fontWeight: "700",
      cursor: "pointer"
    });
    runBtn.onclick = () => {
      pendingExecCommand = null;
      removeSecurityBanner();
      executeBridgeCommand(cmd);
    };

    const dismissBtn = document.createElement("button");
    dismissBtn.textContent = "Dismiss";
    Object.assign(dismissBtn.style, {
      background: "rgba(0,0,0,0.3)",
      color: "#fff",
      border: "1px solid rgba(255,255,255,0.4)",
      borderRadius: "6px",
      padding: "6px 12px",
      cursor: "pointer"
    });
    dismissBtn.onclick = () => {
      pendingExecCommand = null;
      removeSecurityBanner();
    };

    btnRow.append(runBtn, dismissBtn);
    banner.append(header, pre, hint, btnRow);
    document.body.appendChild(banner);
  }

  async function executeBridgeCommand(cmd) {
    try {
      const res = await fetch(`${BRIDGE_URL}/exec`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: cmd })
      });
      const data = await res.json();
      const output = data.output || data.error || "(No output)";
      const box = getComposerElement();
      if (box) {
        box.focus();
        const formatted = `[Terminal Output @ ${getPstTimestamp()}]\n\`\`\`text\n${output}\n\`\`\``;
        if (box.tagName === "TEXTAREA") {
          box.value = formatted;
        } else {
          box.innerText = formatted;
        }
        box.dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (err) {
      console.error("[Gemini Bridge] Execution failed:", err);
    }
  }

  // --- Keyboard Shortcuts ---
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "Space") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "Escape") {
      stopAllAudioAndMic();
    }
  });

  // --- Boot & Throttled Polling (Observer-free to prevent Chrome freeze) ---
  createControlBar();
  checkBridgeHealth();
  setInterval(checkBridgeHealth, 5000);

  let isEvaluating = false;
  setInterval(() => {
    if (isEvaluating || document.hidden) return;
    isEvaluating = true;
    try {
      const generating = isGenerating();
      if (generating) {
        wasGenerating = true;
        clearTimeout(settleTimer);
        clearTimeout(micRearmTimer);
        clearTimeout(ttsFallbackTimer);
        clearTimeout(autoSendTimer);
      } else if (wasGenerating) {
        scheduleStableCheck();
      }
      evaluateTtsAndRearmMic();
      evaluateVoiceAutoSend();
    } catch (err) {
      console.warn("[Gemini Auto-Listen] Loop error:", err);
    } finally {
      isEvaluating = false;
    }
  }, 600);

  console.log(`[Gemini Auto-Listen v${VERSION}] Ready (observer-free).`);
})();
