(() => {
  if (window.__lunoVideoDetectorInstalled) return;
  window.__lunoVideoDetectorInstalled = true;

  let enabled = true;
  let dismissedForPage = false;
  let pill = null;
  let targetVideo = null;
  let scanTimer = 0;

  const isContextValid = () => {
    try { return typeof chrome !== 'undefined' && chrome.runtime && Boolean(chrome.runtime.id); }
    catch (_) { return false; }
  };

  const isLooperActive = () => Boolean(
    document.querySelector('.timeline-container, #video-looper-panel') ||
    window.videoLooperInstance
  );

  const cleanup = () => {
    if (pill && pill.isConnected) pill.remove();
    pill = null;
    targetVideo = null;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = 0; }
  };

  if (isContextValid() && chrome.storage?.local) {
    chrome.storage.local.get(['luno_video_badge'], (res) => {
      if (res && Object.prototype.hasOwnProperty.call(res, 'luno_video_badge')) {
        enabled = Boolean(res.luno_video_badge);
      }
      if (!enabled) hidePill();
      else scanForVideo();
    });
    chrome.storage.onChanged?.addListener((changes) => {
      if (changes && changes.luno_video_badge) {
        enabled = Boolean(changes.luno_video_badge.newValue);
        if (!enabled) hidePill();
        else { dismissedForPage = false; scanForVideo(); }
      }
    });
  }

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestScore = 0;

    for (const v of videos) {
      if (!v.isConnected) continue;
      if (v.closest?.('[data-aardvark-ignore], [data-style-exclude], .lp-shell')) continue;
      const cs = window.getComputedStyle(v);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      const r = v.getBoundingClientRect();
      if (r.width < 180 || r.height < 110) continue;
      if (r.bottom < 20 || r.top > window.innerHeight - 20 || r.right < 20 || r.left > window.innerWidth - 20) continue;

      const area = r.width * r.height;
      const score = area + (!v.paused ? 250000 : 0) + (v.readyState >= 1 ? 40000 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function hidePill() {
    if (pill) pill.style.display = 'none';
  }

  function ensurePill() {
    if (!isContextValid()) { cleanup(); return null; }
    if (pill && pill.isConnected) return pill;

    const wrap = document.createElement('div');
    wrap.id = 'luno-video-looper-pill';
    wrap.setAttribute('data-luno-ext', 'true');
    wrap.setAttribute('data-style-exclude', 'true');
    wrap.setAttribute('data-aardvark-ignore', 'true');
    wrap.style.cssText = [
      'position:fixed',
      'z-index:2147483637',
      'display:none',
      'align-items:center',
      'gap:4px',
      'padding:4px 8px',
      'border-radius:999px',
      'border:1.3px solid rgba(0,242,254,0.68)',
      'background:rgba(8,12,23,0.88)',
      'color:#e2e8f0',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:11.5px',
      'font-weight:700',
      'backdrop-filter:blur(8px)',
      'box-shadow:0 6px 18px rgba(0,0,0,0.5),0 0 14px rgba(0,242,254,0.2)',
      'opacity:0.84',
      'transition:opacity 140ms ease,transform 140ms ease'
    ].join(';');

    const launchBtn = document.createElement('button');
    launchBtn.type = 'button';
    launchBtn.textContent = '🔁 Loop';
    launchBtn.title = 'Open VideoLooper timeline on this video';
    launchBtn.style.cssText = 'background:transparent;border:none;color:#00f2fe;font:inherit;cursor:pointer;padding:0 2px;display:inline-flex;align-items:center;gap:4px;';
    launchBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isContextValid()) { cleanup(); return; }
      hidePill();
      try {
        chrome.runtime.sendMessage({ action: 'injectLooperHere' }, () => {
          if (chrome.runtime?.lastError) {}
        });
      } catch (_) {
        cleanup();
      }
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.title = 'Dismiss on this page';
    closeBtn.style.cssText = 'background:transparent;border:none;color:#94a3b8;font:inherit;font-size:13px;line-height:1;cursor:pointer;padding:0 2px;';
    closeBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      dismissedForPage = true;
      hidePill();
    };

    wrap.addEventListener('pointerenter', () => { wrap.style.opacity = '1'; wrap.style.transform = 'scale(1.04)'; });
    wrap.addEventListener('pointerleave', () => { wrap.style.opacity = '0.84'; wrap.style.transform = 'scale(1)'; });

    wrap.append(launchBtn, closeBtn);
    (document.body || document.documentElement).appendChild(wrap);
    pill = wrap;
    return pill;
  }

  function positionPill() {
    if (!enabled || dismissedForPage || isLooperActive() || !targetVideo || !targetVideo.isConnected) {
      hidePill();
      return;
    }
    const r = targetVideo.getBoundingClientRect();
    if (r.width < 180 || r.height < 110 || r.bottom < 20 || r.top > window.innerHeight - 20) {
      hidePill();
      return;
    }
    const p = ensurePill();
    if (!p) return;
    const left = Math.max(8, Math.min(window.innerWidth - 96, Math.round(r.right - 92)));
    const top = Math.max(8, Math.min(window.innerHeight - 36, Math.round(r.top + 10)));
    p.style.left = left + 'px';
    p.style.top = top + 'px';
    p.style.display = 'inline-flex';
  }

  function scanForVideo() {
    if (!isContextValid()) { cleanup(); return; }
    if (!enabled || dismissedForPage || isLooperActive()) {
      hidePill();
      return;
    }
    targetVideo = findBestVideo();
    positionPill();
  }

  scanTimer = setInterval(scanForVideo, 1800);
  window.addEventListener('scroll', () => { if (targetVideo) positionPill(); }, { passive: true });
  window.addEventListener('resize', () => { if (targetVideo) positionPill(); });
  setTimeout(scanForVideo, 900);
})();