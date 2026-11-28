(() => {
  console.log('[AutoListen v7] Loaded');
  let lastSpokenTurn = null;
  let wasGenerating = false;
  let activeRoot = null;
  let isPaused = false;

  // --- Floating Control Bar ---
  const bar = document.createElement('div');
  bar.id = 'gemini-autolisten-bar';
  Object.assign(bar.style, {
    position: 'fixed',
    bottom: '88px',
    right: '24px',
    zIndex: '2147483647',
    display: 'none',
    gap: '8px',
    alignItems: 'center',
    background: '#1e1f20',
    color: '#e3e3e3',
    border: '1px solid #444746',
    borderRadius: '24px',
    padding: '8px 14px',
    boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: '13px'
  });

  const btnStyle = {
    background: '#333537',
    color: '#e3e3e3',
    border: '1px solid #5e5e5e',
    borderRadius: '16px',
    padding: '5px 12px',
    cursor: 'pointer',
    fontWeight: '600',
    fontSize: '13px'
  };

  const pauseBtn = document.createElement('button');
  pauseBtn.textContent = '⏸ Pause';
  Object.assign(pauseBtn.style, btnStyle);

  const stopBtn = document.createElement('button');
  stopBtn.textContent = '⏹ Stop';
  Object.assign(stopBtn.style, btnStyle);

  bar.appendChild(pauseBtn);
  bar.appendChild(stopBtn);
  document.body.appendChild(bar);

  const showBar = () => {
    isPaused = false;
    pauseBtn.textContent = '⏸ Pause';
    bar.style.display = 'flex';
  };

  const hideBar = () => {
    isPaused = false;
    bar.style.display = 'none';
  };

  // --- Native Gemini Button Finder ---
  const findNativeControl = (keywords) => {
    const scope = activeRoot || document;
    const candidates = [
      ...scope.querySelectorAll('button, [role="button"]'),
      ...document.querySelectorAll('button, [role="button"]')
    ];
    return candidates.find(el => {
      if (bar.contains(el)) return false;
      const txt = (
        el.getAttribute('aria-label') ||
        el.getAttribute('mattooltip') ||
        el.innerText ||
        ''
      ).toLowerCase();
      return keywords.some(k => txt.includes(k));
    });
  };

  const togglePauseResume = () => {
    if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.paused)) {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        isPaused = false;
        pauseBtn.textContent = '⏸ Pause';
      } else {
        window.speechSynthesis.pause();
        isPaused = true;
        pauseBtn.textContent = '▶ Resume';
      }
      return;
    }

    // Native Gemini audio toggle (Pause / Resume / Listen)
    const target = isPaused
      ? findNativeControl(['resume', 'play', 'listen'])
      : findNativeControl(['pause', 'stop listening']);
    if (target) {
      target.click();
      isPaused = !isPaused;
      pauseBtn.textContent = isPaused ? '▶ Resume' : '⏸ Pause';
    }
  };

  const stopPlayback = () => {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    const nativeStop = findNativeControl(['pause', 'stop listening']);
    if (nativeStop && !isPaused) {
      nativeStop.click();
    }
    hideBar();
  };

  pauseBtn.addEventListener('click', togglePauseResume);
  stopBtn.addEventListener('click', stopPlayback);

  // Keyboard shortcuts: Esc = Stop, Alt+Space = Pause/Resume
  document.addEventListener('keydown', (e) => {
    if (bar.style.display === 'none') return;
    if (e.key === 'Escape') {
      stopPlayback();
    } else if (e.altKey && e.code === 'Space') {
      e.preventDefault();
      togglePauseResume();
    }
  });

  // --- Playback Triggers ---
  const speakFallback = (container) => {
    const text = (container.innerText || '').trim();
    if (!text || !window.speechSynthesis) return;
    console.log('[AutoListen v7] Speaking via Web Speech API');
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    utter.onstart = showBar;
    utter.onend = hideBar;
    utter.onerror = hideBar;
    window.speechSynthesis.speak(utter);
    showBar();
  };

  const clickNativeListen = (container) => {
    const direct = [...container.querySelectorAll('button, [role="button"]')].find(el => {
      const txt = (el.getAttribute('aria-label') || el.getAttribute('mattooltip') || el.innerText || '').toLowerCase();
      return txt.includes('listen') || txt.includes('read aloud') || txt.includes('speak');
    });
    if (direct) {
      direct.click();
      showBar();
      return true;
    }

    const moreBtn = [...container.querySelectorAll('button, [role="button"]')].find(el => {
      const txt = (el.getAttribute('aria-label') || el.getAttribute('mattooltip') || el.innerText || '').toLowerCase();
      return txt.includes('more') || txt.includes('options');
    });
    if (moreBtn) {
      moreBtn.click();
      setTimeout(() => {
        const menuItem = [...document.querySelectorAll('[role="menuitem"], button, mat-option')].find(el => {
          const txt = (el.innerText || el.getAttribute('aria-label') || '').toLowerCase();
          return txt.includes('listen') || txt.includes('read aloud');
        });
        if (menuItem) {
          menuItem.click();
          showBar();
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          speakFallback(container);
        }
      }, 350);
      return true;
    }
    return false;
  };

  const isGenerating = () => !!document.querySelector(
    'button[aria-label*="Stop" i], button[mattooltip*="Stop" i], .stop-icon, [data-test-id="stop-button"]'
  );

  const triggerLatestResponse = () => {
    const turns = document.querySelectorAll('model-response, .model-response-text, message-content, [data-message-author-role="model"]');
    const latest = turns[turns.length - 1];
    if (!latest || latest === lastSpokenTurn) return;
    lastSpokenTurn = latest;

    activeRoot = latest.closest('model-response') || latest.parentElement || latest;
    if (!clickNativeListen(activeRoot)) {
      speakFallback(latest);
    }
  };

  setInterval(() => {
    const generating = isGenerating();
    if (generating) {
      wasGenerating = true;
    } else if (wasGenerating) {
      wasGenerating = false;
      setTimeout(triggerLatestResponse, 700);
    }
  }, 400);
})();
