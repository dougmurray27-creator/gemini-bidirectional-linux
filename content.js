/**
 * Gemini Auto-Listen & Human-Gated PTY Bridge (v9.3)
 * ====================================================
 * AUTHORSHIP & CONCEPTION TIMESTAMP:
 *   Created / Revised: 2026-12-06 20:38:00 PST (America/Los_Angeles, 24-Hour)
 *   Co-Authors: Douglas Evan Murray & Gemini
 *
 * WHY THIS EXISTS & WHAT PROBLEM IT SOLVES:
 * 1. Hands-Free Voice Loop: Automatically re-arms the Gemini microphone after
 *    a spoken response finishes, eliminating repeated mouse clicks during live
 *    voice engineering sessions.
 * 2. Zero-Copy-Paste Terminal Loop: Detects tagged command blocks (`exec`) in
 *    Gemini responses and relays user-approved commands to a stateful local
 *    PTY daemon (`bridge.py` on 127.0.0.1:8765), then injects the terminal
 *    output straight back into chat.
 * 3. Sideways Injection ("Bridge Hold"): Lets the human pause execution
 *    mid-workflow to talk with Gemini about changing the next iteration—or
 *    edit the queued command inline—without losing PTY shell state.
 * 4. "Brain-Buffer Refresh" Context Banner + Visual Voice Prompt Cues:
 *    Displays a persistent 2–3 line plain-English summary alongside explicit
 *    "Say Out Loud" prompt badges (`"Bridge Execute"`, `"Bridge Hold"`,
 *    `"Bridge Skip"`), and listens locally via Web Speech API so the user can
 *    authorize, hold, or harden steps purely by voice without guessing phrases.
 * 5. Severe Security Hazard Circuit-Breaker with 24-Hour PST Provenance Stamp:
 *    Flags risky operations in a red warning banner stamped with exact Pacific
 *    Standard Time (`YYYY-MM-DD HH:MM:SS PST/PDT`) and a dynamic NATO phonetic
 *    challenge code (`"Bridge Confirm <Phonetic> <Digit>"`) to prevent
 *    accidental spoken triggers while offering `"Bridge Harden"` to rewrite
 *    the command securely.
 */

(() => {
  if (window.__geminiAutoListenV93Loaded) return;
  window.__geminiAutoListenV93Loaded = true;

  const BRIDGE_URL = "http://127.0.0.1:8765/exec";
  let autoListenPaused = false;
  let wasSpeaking = false;
  let lastHandledBlockHash = "";
  let pendingCommand = null;
  let pendingSummary = "";
  let pendingTimestampPST = "";
  let activeSecurityChallenge = null; // { spoken: "alpha seven", display: "Alpha Seven" }
  let gateRecognition = null;

  const NATO_WORDS = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Hotel", "Sierra", "Tango", "Victor"];
  const NUMBER_WORDS = [
    { word: "One", digit: "1" },
    { word: "Two", digit: "2" },
    { word: "Three", digit: "3" },
    { word: "Four", digit: "4" },
    { word: "Five", digit: "5" },
    { word: "Six", digit: "6" },
    { word: "Seven", digit: "7" },
    { word: "Eight", digit: "8" },
    { word: "Nine", digit: "9" },
  ];

  function generatePhoneticChallenge() {
    const nato = NATO_WORDS[Math.floor(Math.random() * NATO_WORDS.length)];
    const num = NUMBER_WORDS[Math.floor(Math.random() * NUMBER_WORDS.length)];
    return {
      display: `${nato} ${num.word}`,
      matchPatterns: [
        `${nato.toLowerCase()} ${num.word.toLowerCase()}`,
        `${nato.toLowerCase()} ${num.digit}`,
      ],
    };
  }

  // Format exact 24-hour Pacific Time stamp: YYYY-MM-DD HH:MM:SS PST/PDT
  function getPacificTimestamp24() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZoneName: "short",
    }).formatToParts(now);

    const get = (type) => (parts.find((p) => p.type === type) || {}).value || "";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} ${get("timeZoneName")}`;
  }

  // Client-side heuristic patterns for severe security hazards (failsafe layer)
  const HAZARD_RULES = [
    { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f\b/, reason: "Recursive forced deletion (rm -rf) can permanently wipe directories." },
    { pattern: /\bchmod\s+(-R\s+)?777\b/, reason: "World-writable permissions (chmod 777) expose files to any local user or process." },
    { pattern: /0\.0\.0\.0/, reason: "Binding to 0.0.0.0 exposes the service to your entire local network instead of localhost." },
    { pattern: /\b(ufw\s+disable|iptables\s+-F)\b/, reason: "Disabling or flushing firewall rules exposes all listening ports." },
    { pattern: /\b(curl|wget)\b[^|\n]+\|\s*(sudo\s+)?(ba)?sh\b/, reason: "Piping remote scripts directly into a shell executes unverified code." },
    { pattern: /\/etc\/(sudoers|shadow|passwd)|~\/\.ssh/, reason: "Modifies critical authentication, privilege escalation, or SSH key files." },
    { pattern: /\bdd\s+if=|\bmkfs\./, reason: "Raw block-device write or filesystem format can destroy disk partitions." },
  ];

  function detectSecurityHazard(command, explicitSecurityNote) {
    if (explicitSecurityNote) return explicitSecurityNote;
    for (const rule of HAZARD_RULES) {
      if (rule.pattern.test(command)) return rule.reason;
    }
    return null;
  }

  // --- 1. Floating Top-Right Voice Control Bar ---
  const voiceBar = document.createElement("div");
  voiceBar.id = "gemini-voice-control-bar";
  Object.assign(voiceBar.style, {
    position: "fixed",
    top: "76px",
    right: "24px",
    zIndex: "99999",
    display: "flex",
    gap: "8px",
    alignItems: "center",
    background: "rgba(24, 26, 32, 0.94)",
    color: "#f1f3f4",
    padding: "8px 12px",
    borderRadius: "10px",
    border: "1px solid rgba(255, 255, 255, 0.16)",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
  });

  const statusBadge = document.createElement("span");
  statusBadge.textContent = "Mic Loop: Active";
  statusBadge.style.fontWeight = "600";
  statusBadge.style.color = "#8ab4f8";

  const pauseBtn = document.createElement("button");
  pauseBtn.textContent = "Pause (Alt+Space)";
  Object.assign(pauseBtn.style, {
    background: "#303134",
    color: "#e8eaed",
    border: "1px solid #5f6368",
    borderRadius: "6px",
    padding: "4px 10px",
    cursor: "pointer",
  });

  const stopBtn = document.createElement("button");
  stopBtn.textContent = "Stop (Esc)";
  Object.assign(stopBtn.style, {
    background: "#5c2b29",
    color: "#f28b82",
    border: "1px solid #f28b82",
    borderRadius: "6px",
    padding: "4px 10px",
    cursor: "pointer",
  });

  voiceBar.append(statusBadge, pauseBtn, stopBtn);
  document.body.appendChild(voiceBar);

  // --- 2. Persistent Context Card + Visual Voice Prompt Cues + Security Banner ---
  const gateCard = document.createElement("div");
  gateCard.id = "gemini-pty-gate-card";
  Object.assign(gateCard.style, {
    position: "fixed",
    top: "126px",
    right: "24px",
    width: "460px",
    maxWidth: "92vw",
    zIndex: "99999",
    display: "none",
    flexDirection: "column",
    gap: "10px",
    background: "#1e2028",
    color: "#e8eaed",
    padding: "14px 16px",
    borderRadius: "12px",
    border: "1px solid #8ab4f8",
    boxShadow: "0 8px 28px rgba(0, 0, 0, 0.45)",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
  });

  const stepHeader = document.createElement("div");
  Object.assign(stepHeader.style, {
    fontWeight: "700",
    fontSize: "12px",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    color: "#8ab4f8",
  });

  // 2–3 line plain-English "brain-buffer" summary
  const contextSummary = document.createElement("div");
  Object.assign(contextSummary.style, {
    lineHeight: "1.45",
    color: "#f1f3f4",
    background: "rgba(138, 180, 248, 0.08)",
    padding: "8px 10px",
    borderRadius: "8px",
    borderLeft: "3px solid #8ab4f8",
  });

  // Visual "Say Out Loud" Suggested Prompt Replies Box
  const voiceCueBox = document.createElement("div");
  Object.assign(voiceCueBox.style, {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    background: "#16181f",
    border: "1px solid #3c4043",
    borderRadius: "8px",
    padding: "8px 10px",
  });

  const voiceCueTitle = document.createElement("div");
  voiceCueTitle.textContent = "SAY OUT LOUD TO CONTROL:";
  Object.assign(voiceCueTitle.style, {
    fontSize: "11px",
    fontWeight: "700",
    letterSpacing: "0.05em",
    color: "#9aa0a6",
  });

  const voiceCuePills = document.createElement("div");
  Object.assign(voiceCuePills.style, {
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
  });

  const voiceHeardStatus = document.createElement("div");
  Object.assign(voiceHeardStatus.style, {
    fontFamily: "monospace",
    fontSize: "11px",
    color: "#81c995",
  });

  voiceCueBox.append(voiceCueTitle, voiceCuePills, voiceHeardStatus);

  // Severe Security Hazard Red Banner with 24-Hour PST Provenance Stamp
  const securityBanner = document.createElement("div");
  Object.assign(securityBanner.style, {
    display: "none",
    flexDirection: "column",
    gap: "8px",
    background: "rgba(217, 48, 37, 0.18)",
    border: "1px solid #f28b82",
    borderLeft: "4px solid #ea4335",
    borderRadius: "8px",
    padding: "10px",
    color: "#fad2cf",
  });

  const securityTimestamp = document.createElement("div");
  Object.assign(securityTimestamp.style, {
    fontFamily: "monospace",
    fontSize: "11px",
    color: "#f28b82",
    letterSpacing: "0.03em",
  });

  const securityText = document.createElement("div");
  securityText.style.lineHeight = "1.4";
  securityText.style.fontWeight = "600";

  const securityBtnRow = document.createElement("div");
  Object.assign(securityBtnRow.style, {
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
  });

  const makeBtn = (label, bg, fg) => {
    const b = document.createElement("button");
    b.textContent = label;
    Object.assign(b.style, {
      background: bg,
      color: fg,
      border: "none",
      borderRadius: "6px",
      padding: "6px 10px",
      fontWeight: "600",
      fontSize: "12px",
      cursor: "pointer",
    });
    return b;
  };

  const secYesBtn = makeBtn("Yes, Proceed", "#c5221f", "#ffffff");
  const secNoBtn = makeBtn("No, Cancel", "#3c4043", "#e8eaed");
  const secHardenBtn = makeBtn("Alter to More Secure", "#1a73e8", "#ffffff");

  securityBtnRow.append(secYesBtn, secNoBtn, secHardenBtn);
  securityBanner.append(securityTimestamp, securityText, securityBtnRow);

  // Editable command drawer
  const cmdEditor = document.createElement("textarea");
  cmdEditor.rows = 4;
  Object.assign(cmdEditor.style, {
    width: "100%",
    boxSizing: "border-box",
    background: "#121317",
    color: "#81c995",
    border: "1px solid #3c4043",
    borderRadius: "6px",
    padding: "8px",
    fontFamily: "monospace",
    fontSize: "12px",
    resize: "vertical",
  });

  // Standard three-way gate row
  const standardBtnRow = document.createElement("div");
  Object.assign(standardBtnRow.style, {
    display: "flex",
    gap: "8px",
    justifyContent: "flex-end",
  });

  const runBtn = makeBtn("Run", "#1e8e3e", "#ffffff");
  const holdBtn = makeBtn("Hold / Discuss", "#f9ab00", "#202124");
  const skipBtn = makeBtn("Skip", "#3c4043", "#e8eaed");

  standardBtnRow.append(skipBtn, holdBtn, runBtn);
  gateCard.append(stepHeader, contextSummary, voiceCueBox, securityBanner, cmdEditor, standardBtnRow);
  document.body.appendChild(gateCard);

  function renderVoiceCuePills(cues) {
    voiceCuePills.innerHTML = "";
    for (const cue of cues) {
      const pill = document.createElement("span");
      pill.textContent = `"${cue.phrase}"`;
      Object.assign(pill.style, {
        background: cue.bg || "#282a36",
        color: cue.fg || "#e8eaed",
        border: `1px solid ${cue.border || "#5f6368"}`,
        borderRadius: "6px",
        padding: "4px 8px",
        fontFamily: "monospace",
        fontSize: "12px",
        fontWeight: "700",
      });
      voiceCuePills.appendChild(pill);
    }
  }

  // --- 3. Local Gate Voice Listener & TTS Prompt ---
  function stopGateVoiceListener() {
    if (gateRecognition) {
      try {
        gateRecognition.onend = null;
        gateRecognition.stop();
      } catch (_) {}
      gateRecognition = null;
    }
  }

  function startGateVoiceListener() {
    stopGateVoiceListener();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || !pendingCommand) {
      voiceHeardStatus.textContent = "Voice gate: Click a button or use chrome mic.";
      return;
    }

    gateRecognition = new SpeechRec();
    gateRecognition.lang = "en-US";
    gateRecognition.continuous = true;
    gateRecognition.interimResults = true;

    voiceHeardStatus.textContent = "Listening for 'Bridge ...' command...";

    gateRecognition.onresult = (event) => {
      if (!document.hasFocus() || !pendingCommand) return;
      const latest = event.results[event.results.length - 1];
      const transcript = latest[0].transcript.trim().toLowerCase();
      voiceHeardStatus.textContent = `Heard: "${transcript}"`;

      if (!latest.isFinal) return;

      if (activeSecurityChallenge) {
        // Security hazard mode: require exact dynamic challenge code or explicit harden/cancel
        const matchedChallenge = activeSecurityChallenge.matchPatterns.some((p) =>
          transcript.includes(`bridge confirm ${p}`)
        );
        if (matchedChallenge) {
          stopGateVoiceListener();
          executeQueuedCommand(secYesBtn, "Yes, Proceed");
        } else if (transcript.includes("bridge harden") || transcript.includes("alter to more secure")) {
          stopGateVoiceListener();
          secHardenBtn.click();
        } else if (transcript.includes("bridge cancel") || transcript.includes("bridge no")) {
          stopGateVoiceListener();
          secNoBtn.click();
        }
      } else {
        // Standard step mode
        if (transcript.includes("bridge execute") || transcript.includes("bridge run")) {
          stopGateVoiceListener();
          executeQueuedCommand(runBtn, "Run");
        } else if (transcript.includes("bridge hold") || transcript.includes("bridge discuss")) {
          stopGateVoiceListener();
          holdBtn.click();
        } else if (transcript.includes("bridge skip")) {
          stopGateVoiceListener();
          skipBtn.click();
        }
      }
    };

    gateRecognition.onerror = () => {
      voiceHeardStatus.textContent = "Gate mic idle (click buttons or Hold / Discuss to speak).";
    };

    gateRecognition.onend = () => {
      // Keep listening while the gate card remains open
      if (pendingCommand && gateCard.style.display !== "none") {
        try {
          gateRecognition.start();
        } catch (_) {}
      }
    };

    try {
      gateRecognition.start();
    } catch (_) {}
  }

  function speakGatePrompt(textToSpeak) {
    if (!("speechSynthesis" in window)) {
      startGateVoiceListener();
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(textToSpeak);
    utter.rate = 1.05;
    utter.onend = () => startGateVoiceListener();
    utter.onerror = () => startGateVoiceListener();
    window.speechSynthesis.speak(utter);
  }

  // --- 4. Voice Loop Helpers ---
  function togglePause(forceState) {
    autoListenPaused = typeof forceState === "boolean" ? forceState : !autoListenPaused;
    statusBadge.textContent = autoListenPaused ? "Mic Loop: Paused" : "Mic Loop: Active";
    statusBadge.style.color = autoListenPaused ? "#fdd663" : "#8ab4f8";
    pauseBtn.textContent = autoListenPaused ? "Resume (Alt+Space)" : "Pause (Alt+Space)";
  }

  function clickMicButton() {
    if (autoListenPaused) return;
    const micBtn = document.querySelector(
      'button[aria-label*="Microphone"], button[aria-label*="Use microphone"]'
    );
    if (micBtn && !micBtn.disabled) micBtn.click();
  }

  function stopSpeakingOrMic() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    stopGateVoiceListener();
    const stopSpeak = document.querySelector(
      'button[aria-label*="Stop"], button[aria-label*="Interrupt"]'
    );
    if (stopSpeak) stopSpeak.click();
    togglePause(true);
  }

  pauseBtn.addEventListener("click", () => togglePause());
  stopBtn.addEventListener("click", () => stopSpeakingOrMic());

  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "Space") {
      e.preventDefault();
      togglePause();
    } else if (e.key === "Escape") {
      stopSpeakingOrMic();
    }
  });

  // --- 5. Chat Injection Helper ---
  function submitResultToGemini(text) {
    const inputBox = document.querySelector(
      'div[contenteditable="true"][role="textbox"], textarea'
    );
    if (!inputBox) return;

    inputBox.focus();
    document.execCommand("insertText", false, text);

    setTimeout(() => {
      const sendBtn = document.querySelector(
        'button[aria-label*="Send"], button[data-testid="send-button"]'
      );
      if (sendBtn && !sendBtn.disabled) sendBtn.click();
    }, 250);
  }

  // --- 6. Shared Execution Routine ---
  async function executeQueuedCommand(triggerBtn, idleLabel) {
    const commandToRun = cmdEditor.value.trim();
    if (!commandToRun) return;

    stopGateVoiceListener();
    triggerBtn.textContent = "Running...";
    triggerBtn.disabled = true;

    try {
      const res = await fetch(BRIDGE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: commandToRun }),
      });
      const data = await res.json();
      gateCard.style.display = "none";
      pendingCommand = null;
      activeSecurityChallenge = null;

      const execStamp = data.executed_at_pst || getPacificTimestamp24();
      const feedback =
        `[PTY Exit ${data.exit_code}${data.timed_out ? " - TIMED OUT" : ""} | ${execStamp}]\n` +
        "```text\n" +
        (data.output || "(no output)") +
        "\n```";

      submitResultToGemini(feedback);
    } catch (err) {
      contextSummary.textContent =
        "Bridge unreachable on 127.0.0.1:8765. Start ~/gemini-terminal-bridge/bridge.py and retry.";
    } finally {
      triggerBtn.textContent = idleLabel;
      triggerBtn.disabled = false;
    }
  }

  runBtn.addEventListener("click", () => executeQueuedCommand(runBtn, "Run"));

  holdBtn.addEventListener("click", () => {
    stopGateVoiceListener();
    stepHeader.textContent = `HELD FOR DISCUSSION [${getPacificTimestamp24()}] — SPEAK OR EDIT`;
    togglePause(false);
    clickMicButton();
  });

  skipBtn.addEventListener("click", () => {
    stopGateVoiceListener();
    gateCard.style.display = "none";
    pendingCommand = null;
    activeSecurityChallenge = null;
    submitResultToGemini(`[PTY Step Skipped by User | ${getPacificTimestamp24()}]`);
  });

  secYesBtn.addEventListener("click", () => executeQueuedCommand(secYesBtn, "Yes, Proceed"));

  secNoBtn.addEventListener("click", () => {
    stopGateVoiceListener();
    gateCard.style.display = "none";
    pendingCommand = null;
    activeSecurityChallenge = null;
    submitResultToGemini(
      `[PTY Step Cancelled by User due to Security Hazard Warning | Flagged: ${pendingTimestampPST} | Cancelled: ${getPacificTimestamp24()}]`
    );
  });

  secHardenBtn.addEventListener("click", () => {
    stopGateVoiceListener();
    const rejectedCmd = cmdEditor.value.trim();
    const actionStamp = getPacificTimestamp24();
    gateCard.style.display = "none";
    pendingCommand = null;
    activeSecurityChallenge = null;
    submitResultToGemini(
      `[Security Hardening Requested | Flagged: ${pendingTimestampPST} | Requested: ${actionStamp}] ` +
      `The previous command triggered a severe security warning ("${securityText.textContent}"). ` +
      `Please rewrite this step to achieve the exact same net goal (${pendingSummary}) using a safer, least-privilege approach:\n` +
      "```bash\n" + rejectedCmd + "\n```"
    );
  });

  // --- 7. Observer: Detect Finished Responses, Re-arm Mic, and Surface `exec` Blocks ---
  function inspectLatestTurn() {
    const stopGeneratingBtn = document.querySelector('button[aria-label*="Stop generating"]');
    const isSpeakingNow = Boolean(
      document.querySelector('button[aria-label*="Stop response"], button[aria-label*="Pause"]')
    );

    if (wasSpeaking && !isSpeakingNow && !stopGeneratingBtn && !pendingCommand) {
      setTimeout(clickMicButton, 450);
    }
    wasSpeaking = isSpeakingNow;

    if (stopGeneratingBtn) return;

    const codeBlocks = document.querySelectorAll("pre code");
    if (!codeBlocks.length) return;

    const latestCode = codeBlocks[codeBlocks.length - 1];
    const className = latestCode.className || "";
    if (!className.includes("language-exec")) return;

    const rawText = latestCode.innerText.trim();
    if (!rawText || rawText === lastHandledBlockHash) return;
    lastHandledBlockHash = rawText;

    const lines = rawText.split("\n");
    let stepTitle = "Pending Terminal Step";
    let explicitSecurityNote = "";
    let explicitTimestamp = "";
    const summaryLines = [];
    const cmdLines = [];

    for (const line of lines) {
      if (line.startsWith("# STEP:")) {
        stepTitle = line.replace("# STEP:", "").trim();
      } else if (line.startsWith("# WHY:")) {
        summaryLines.push(line.replace("# WHY:", "").trim());
      } else if (line.startsWith("# TIMESTAMP:")) {
        explicitTimestamp = line.replace("# TIMESTAMP:", "").trim();
      } else if (line.startsWith("# SECURITY:")) {
        explicitSecurityNote = line.replace("# SECURITY:", "").trim();
      } else {
        cmdLines.push(line);
      }
    }

    pendingTimestampPST = explicitTimestamp || getPacificTimestamp24();
    pendingCommand = cmdLines.join("\n").trim();
    pendingSummary =
      summaryLines.slice(0, 3).join(" ") ||
      "Executes the queued shell commands in your local bash session and returns the output.";

    stepHeader.textContent = `${stepTitle}  •  ${pendingTimestampPST}`;
    contextSummary.textContent = pendingSummary;
    cmdEditor.value = pendingCommand;

    const hazardReason = detectSecurityHazard(pendingCommand, explicitSecurityNote);
    if (hazardReason) {
      activeSecurityChallenge = generatePhoneticChallenge();
      gateCard.style.borderColor = "#ea4335";
      securityTimestamp.textContent = `FLAGGED AT: ${pendingTimestampPST}`;
      securityText.textContent = `SEVERE SECURITY HAZARD: ${hazardReason}`;
      securityBanner.style.display = "flex";
      standardBtnRow.style.display = "none";

      renderVoiceCuePills([
        { phrase: `Bridge Confirm ${activeSecurityChallenge.display}`, bg: "#5c2b29", fg: "#fad2cf", border: "#f28b82" },
        { phrase: "Bridge Harden", bg: "#174ea6", fg: "#d2e3fc", border: "#8ab4f8" },
        { phrase: "Bridge Cancel", bg: "#282a36", fg: "#e8eaed", border: "#5f6368" },
      ]);

      gateCard.style.display = "flex";
      togglePause(true);
      speakGatePrompt(
        `Severe security hazard. ${hazardReason} Say Bridge Confirm ${activeSecurityChallenge.display}, Bridge Harden, or Bridge Cancel.`
      );
    } else {
      activeSecurityChallenge = null;
      gateCard.style.borderColor = "#8ab4f8";
      securityBanner.style.display = "none";
      standardBtnRow.style.display = "flex";

      renderVoiceCuePills([
        { phrase: "Bridge Execute", bg: "#134e2a", fg: "#ceead6", border: "#81c995" },
        { phrase: "Bridge Hold", bg: "#5c4813", fg: "#feefc3", border: "#fdd663" },
        { phrase: "Bridge Skip", bg: "#282a36", fg: "#e8eaed", border: "#5f6368" },
      ]);

      gateCard.style.display = "flex";
      togglePause(true);
      speakGatePrompt(`${pendingSummary} Say Bridge Execute, Bridge Hold, or Bridge Skip.`);
    }
  }

  const observer = new MutationObserver(() => inspectLatestTurn());
  observer.observe(document.body, { childList: true, subtree: true });
})();
