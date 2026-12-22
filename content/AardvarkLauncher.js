(() => {
  if (window.__lunoAardvarkLauncherInstalled) return;
  window.__lunoAardvarkLauncherInstalled = true;

  const TAP_SETTING_KEY = 'aardvark_tap_trigger'; // 'triple-shift' | 'double-alt' | 'off'
  const MAX_HOLD_MS = 320;
  const MAX_TAP_GAP_MS = 450;

  let tapMode = 'triple-shift';
  let modKey = null;
  let modDownAt = 0;
  let modDirtied = false;
  let tapTimes = [];

  const isContextValid = () => {
    try { return typeof chrome !== 'undefined' && chrome.runtime && Boolean(chrome.runtime.id); }
    catch (_) { return false; }
  };

  const recordPointer = (e) => {
    if (!e || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    window.__aardvarkLastPointer = { x: e.clientX, y: e.clientY, ts: Date.now() };
  };

  // Continuously record pointer so keyboard launches highlight immediately without moving the mouse.
  window.addEventListener('pointermove', recordPointer, { capture: true, passive: true });
  window.addEventListener('mousemove', recordPointer, { capture: true, passive: true });
  window.addEventListener('pointerdown', recordPointer, { capture: true, passive: true });
  window.addEventListener('mousedown', recordPointer, { capture: true, passive: true });
  window.addEventListener('contextmenu', recordPointer, { capture: true, passive: true });

  if (isContextValid() && chrome.storage?.local) {
    chrome.storage.local.get([TAP_SETTING_KEY], (res) => {
      if (chrome.runtime?.lastError) return;
      if (res && typeof res[TAP_SETTING_KEY] === 'string') {
        tapMode = res[TAP_SETTING_KEY];
      }
    });
    chrome.storage.onChanged?.addListener((changes) => {
      if (changes && Object.prototype.hasOwnProperty.call(changes, TAP_SETTING_KEY)) {
        tapMode = String(changes[TAP_SETTING_KEY].newValue || 'off');
        tapTimes = [];
      }
    });
  }

  const getDeepActiveElement = () => {
    let cur = document.activeElement;
    let d = 0;
    while (cur && cur.shadowRoot && cur.shadowRoot.activeElement && d++ < 10) {
      cur = cur.shadowRoot.activeElement;
    }
    return cur;
  };

  const isEditableTarget = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('contenteditable') === '') {
      return true;
    }
    if (el.getAttribute?.('role') === 'textbox') return true;
    return Boolean(el.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'));
  };

  const showLauncherToast = (msg, accent = '#00f2fe', ms = 3600) => {
    const old = document.getElementById('__luno_aardvark_launcher_toast__');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = '__luno_aardvark_launcher_toast__';
    el.setAttribute('data-style-exclude', 'true');
    el.setAttribute('data-aardvark-ignore', 'true');
    el.style.cssText = `position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:8px 14px;border-radius:10px;background:rgba(9,13,24,0.96);border:1.5px solid ${accent};color:#f8fafc;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:700;box-shadow:0 12px 30px rgba(0,0,0,0.72);pointer-events:none;`;
    el.textContent = msg;
    (document.body || document.documentElement).appendChild(el);
    setTimeout(() => el.remove(), ms);
  };

  const requestAardvark = (mode = 'toggle') => {
    if (!isContextValid()) {
      showLauncherToast('🔄 LunoExtension was reloaded — refresh this page (Cmd+R) to use Aardvark', '#f59e0b', 4600);
      return;
    }
    const coords = window.__aardvarkLastPointer
      ? { x: window.__aardvarkLastPointer.x, y: window.__aardvarkLastPointer.y }
      : null;
    try {
      chrome.runtime.sendMessage({ action: 'toggleAardvarkHere', mode, coords }, (resp) => {
        const err = chrome.runtime?.lastError?.message || (resp && resp.ok === false ? resp.error : null);
        if (err) showLauncherToast('⚠️ Aardvark launch failed: ' + err, '#ef4444', 4500);
      });
    } catch (_) {
      showLauncherToast('🔄 LunoExtension context reset — refresh this page (Cmd+R)', '#f59e0b', 4600);
    }
  };

  const resetMod = () => {
    modKey = null;
    modDownAt = 0;
    modDirtied = false;
  };

  window.addEventListener('keydown', (e) => {
    const rawTarget = typeof e.composedPath === 'function' ? (e.composedPath()[0] || e.target) : e.target;
    const activeTarget = getDeepActiveElement();

    // Fallback Ctrl+Shift+A (background.js debounces so chrome.commands + this never double-toggle).
    const isCtrlShiftA = !e.repeat && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey &&
      (e.code === 'KeyA' || String(e.key || '').toLowerCase() === 'a');
    if (isCtrlShiftA) {
      resetMod();
      tapTimes = [];
      if (isEditableTarget(rawTarget) || isEditableTarget(activeTarget)) return;
      e.preventDefault();
      e.stopPropagation();
      requestAardvark('toggle');
      return;
    }

    if (e.key === 'Shift' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
      modKey = 'shift';
      modDownAt = Date.now();
      modDirtied = false;
      return;
    }
    if (e.key === 'Alt' && !e.repeat && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
      modKey = 'alt';
      modDownAt = Date.now();
      modDirtied = false;
      return;
    }

    // Any non-modifier key cancels a bare Shift/Alt tap so normal typing (Shift+A, etc.) never fires.
    modDirtied = true;
    tapTimes = [];
  }, true);

  window.addEventListener('keyup', (e) => {
    const released = e.key === 'Shift' ? 'shift' : (e.key === 'Alt' ? 'alt' : null);
    if (!released || released !== modKey) return;

    const heldMs = Date.now() - modDownAt;
    const cleanTap = !modDirtied && heldMs <= MAX_HOLD_MS;
    resetMod();

    if (!cleanTap || tapMode === 'off') return;
    if (window.__aardvarkInstance?.isActive) {
      tapTimes = [];
      return;
    }

    const wantKey = tapMode === 'double-alt' ? 'alt' : 'shift';
    const wantCount = tapMode === 'double-alt' ? 2 : 3;
    if (released !== wantKey) {
      tapTimes = [];
      return;
    }

    const rawTarget = typeof e.composedPath === 'function' ? (e.composedPath()[0] || e.target) : e.target;
    const activeTarget = getDeepActiveElement();
    if (isEditableTarget(rawTarget) || isEditableTarget(activeTarget)) {
      tapTimes = [];
      return;
    }

    const now = Date.now();
    if (tapTimes.length > 0 && (now - tapTimes[tapTimes.length - 1]) > MAX_TAP_GAP_MS) {
      tapTimes = [];
    }
    tapTimes.push(now);

    if (tapTimes.length >= wantCount) {
      tapTimes = [];
      requestAardvark('activate');
    }
  }, true);

  window.addEventListener('blur', () => {
    resetMod();
    tapTimes = [];
  });
})();