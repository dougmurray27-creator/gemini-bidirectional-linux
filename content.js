(() => {
  const VERSION = "9.7";
  if (window.__geminiAutoListenLoaded === VERSION) return;
  window.__geminiAutoListenLoaded = VERSION;

  const BRIDGE_URL = "http://127.0.0.1:8765";
  const STORAGE_KEY = "gemini_auto_listen_state_v97";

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

  // --- Robust Click (Pointer + Mouse + Native Click for Angular/Material buttons) ---
  function humanClick(el) {
    if (!el) return false;
    try {
      const rect = el.getBoundingClientRect();
      const opts = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2
      };
      el.dispatchEvent(new PointerEvent("pointerdown", opts));
      el.dispatchEvent(new MouseEvent("mousedown", opts));
      el.dispatchEvent(new PointerEvent("pointerup", opts));
      el.dispatchEvent(new MouseEvent("mouseup", opts));
      el.click();
      return true;
    } catch (_) {
      try {
        el.click();
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  // --- Deep DOM + ShadowRoot Walker ---
  function queryAllDeep(root, predicate, acc = []) {
    if (!root) return acc;
    const stack = [root];
    const visited = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (!node || visited.has(node)) continue;
      visited.add(node);

      if (
        node.nodeType === Node.ELEMENT_NODE ||
        node.nodeType === Node.DOCUMENT_NODE ||
        node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
      ) {
        if (node.nodeType === Node.ELEMENT_NODE && predicate(node)) {
          acc.push(node);
        }
        if (node.shadowRoot) {
          stack.push(node.shadowRoot);
        }
        const children = node.children || node.childNodes || [];
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
        }
      }
    }
    return acc;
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
      pauseBtn.style.background = "#1a73e8";
      setTimeout(() => {
        pauseBtn.style.background = "#2d3139";
      }, 250);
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
    const responses = queryAllDeep(document, (el) => {
      const tag = (el.tagName || "").toLowerCase();
      return tag === "model-response" || tag === "message-content" || el.classList?.contains("model-response-text");
    });
    return responses.length ? responses[responses.length - 1] : null;
  }

  function getTurnContainer(latest) {
    return (
      latest.closest(
        "response-container, .conversation-turn, [data-test-id*='response'], .response-container"
      ) ||
      latest.parentElement ||
      document
    );
  }

  function getElementLabel(el) {
    return (
      el.getAttribute("aria-label") ||
      el.getAttribute("data-tooltip") ||
      el.getAttribute("title") ||
      el.innerText ||
      el.textContent ||
      ""
    )
      .trim()
      .toLowerCase();
  }

  function findListenElement(root) {
    const candidates = queryAllDeep(root, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar")) return false;
      const tag = (el.tagName || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      return tag === "button" || role === "button" || role === "menuitem";
    });
    return candidates.find((el) => {
      const lbl = getElementLabel(el);
      return (
        lbl === "listen" ||
        lbl.startsWith("listen ") ||
        lbl.includes("read aloud") ||
        lbl.includes("listen to")
      );
    });
  }

  function findMoreMenuButton(root) {
    const candidates = queryAllDeep(root, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar")) return false;
      const tag = (el.tagName || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      return tag === "button" || role === "button";
    });
    return candidates.find((el) => {
      const lbl = getElementLabel(el);
      return (
        lbl.includes("more") ||
        lbl.includes("show more") ||
        lbl.includes("options") ||
        lbl === "⋮" ||
        lbl === "more_vert"
      );
    });
  }

  function activateNativeListen(turnRoot, onComplete) {
    let direct = findListenElement(turnRoot) || findListenElement(document);
    if (direct && !direct.disabled) {
      console.log("[Gemini Auto-Listen] Clicking direct Listen button:", getElementLabel(direct));
      humanClick(direct);
      if (onComplete) onComplete(true);
      return;
    }

    const moreBtn = findMoreMenuButton(turnRoot);
    if (moreBtn && !moreBtn.disabled) {
      console.log("[Gemini Auto-Listen] Opening More menu to find Listen...");
      humanClick(moreBtn);
      setTimeout(() => {
        const menuListen = findListenElement(document);
        if (menuListen && !menuListen.disabled) {
          console.log("[Gemini Auto-Listen] Clicking menu Listen item:", getElementLabel(menuListen));
          humanClick(menuListen);
          if (onComplete) onComplete(true);
        } else {
          if (onComplete) onComplete(false);
        }
      }, 300);
      return;
    }

    if (onComplete) onComplete(false);
  }

  function speakWithFallback(text) {
    if (!window.speechSynthesis || !text) return false;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/\s+/g, " ").trim().slice(0, 1200);
      const utter = new SpeechSynthesisUtterance(clean);
      utter.onend = () => {
        if (state.autoTalk) armMicrophone();
      };
      utter.onerror = () => {
        if (state.autoTalk) armMicrophone();
      };
      window.speechSynthesis.speak(utter);
      console.log("[Gemini Auto-Listen] Spoken via speechSynthesis fallback.");
      return true;
    } catch (err) {
      console.warn("[Gemini Auto-Listen] speechSynthesis fallback failed:", err);
      return false;
    }
  }

  function isGenerating() {
    return Boolean(
      queryAllDeep(document, (el) => {
        if (el.closest?.("#gemini-auto-listen-bar")) return false;
        const lbl = getElementLabel(el);
        return lbl.includes("stop generating") || lbl.includes("stop response");
      }).length
    );
  }

  function isSpeaking() {
    if (window.speechSynthesis && window.speechSynthesis.speaking) return true;
    return (
      queryAllDeep(document, (el) => {
        if (el.closest?.("#gemini-auto-listen-bar")) return false;
        const lbl = getElementLabel(el);
        return lbl.includes("pause") || lbl.includes("stop listening") || lbl.includes("stop speaking");
      }).length > 0
    );
  }

  function isMicActive() {
    const micBtn = findMicButton();
    if (!micBtn) return false;
    const label = getElementLabel(micBtn);
    const pressed = micBtn.getAttribute("aria-pressed");
    return (
      pressed === "true" ||
      label.includes("stop") ||
      label.includes("listening") ||
      label.includes("mute")
    );
  }

  function findMicButton() {
    return queryAllDeep(document, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar")) return false;
      const tag = (el.tagName || "").toLowerCase();
      if (tag !== "button" && el.getAttribute("role") !== "button") return false;
      const label = getElementLabel(el);
      return label.includes("microphone") || label.includes("use mic") || label.includes("voice input");
    })[0];
  }

  function findSendButton() {
    return queryAllDeep(document, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar") || el.disabled) return false;
      const tag = (el.tagName || "").toLowerCase();
      if (tag !== "button" && el.getAttribute("role") !== "button") return false;
      const label = getElementLabel(el);
      return label.includes("send message") || label === "send";
    })[0];
  }

  function getComposerElement() {
    return queryAllDeep(document, (el) => {
      const tag = (el.tagName || "").toLowerCase();
      return (el.isContentEditable && el.getAttribute("role") === "textbox") || tag === "textarea";
    })[0];
  }

  function clearComposerBox() {
    const box = getComposerElement();
    if (!box) return;
    box.focus();
    if ((box.tagName || "").toLowerCase() === "textarea") {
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
      humanClick(mic);
    }
  }

  function togglePlayPause() {
    const pauseBtn = queryAllDeep(document, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar")) return false;
      const lbl = getElementLabel(el);
      return lbl === "pause" || lbl.startsWith("pause ");
    })[0];
    if (pauseBtn) {
      humanClick(pauseBtn);
      return;
    }

    if (window.speechSynthesis && window.speechSynthesis.speaking) {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      else window.speechSynthesis.pause();
      return;
    }

    const latest = getLatestResponseContainer();
    const scope = latest ? getTurnContainer(latest) : document;
    const text = latest ? (latest.innerText || "").trim() : "";
    activateNativeListen(scope, (started) => {
      if (!started && text) speakWithFallback(text);
    });
  }

  function stopAllAudioAndMic() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    queryAllDeep(document, (el) => {
      if (el.closest?.("#gemini-auto-listen-bar")) return false;
      const lbl = getElementLabel(el);
      if (lbl.includes("pause") || lbl.includes("stop listening") || lbl.includes("stop speaking")) {
        humanClick(el);
      }
    });
    if (isMicActive()) {
      const mic = findMicButton();
      if (mic) humanClick(mic);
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

    scanLatestForExecBlocks(latest);

    const turnRoot = getTurnContainer(latest);
    setTimeout(() => {
      activateNativeListen(turnRoot, (started) => {
        if (started) {
          if (state.autoTalk) {
            clearTimeout(ttsFallbackTimer);
            ttsFallbackTimer = setTimeout(() => {
              if (!isSpeaking()) armMicrophone();
            }, 1800);
          }
        } else {
          const spoke = speakWithFallback(text);
          if (!spoke && state.autoTalk) {
            clearTimeout(micRearmTimer);
            micRearmTimer = setTimeout(armMicrophone, 600);
          }
        }
      });
    }, 500);
  }

  function scheduleStableCheck() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (!isGenerating()) {
        wasGenerating = false;
        triggerPlaybackOnLatest();
      }
    }, 500);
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
            humanClick(sendBtn);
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

  function removeSecurityBanner() {
    const banner = document.getElementById("gal-security-banner");
    if (banner) banner.remove();
  }

  function scanLatestForExecBlocks(container) {
    if (!state.bridgeEnabled || !container || !bridgeOnline) return;
    const codeBlocks = queryAllDeep(container, (el) => {
      const tag = (el.tagName || "").toLowerCase();
      return tag === "code" || tag === "pre";
    });
    for (const block of codeBlocks) {
      const raw = (block.textContent || "").trim();
      if (raw.startsWith("exec\n")) {
        pendingExecCommand = raw.slice(5).trim();
        break;
      }
    }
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
        if ((box.tagName || "").toLowerCase() === "textarea") {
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

  console.log(`[Gemini Auto-Listen v${VERSION}] Ready.`);
})();
