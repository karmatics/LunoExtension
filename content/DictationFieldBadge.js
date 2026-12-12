(() => {
  if (window.__aardvarkDictationBadgeInstalled) return;
  window.__aardvarkDictationBadgeInstalled = true;

  let enabled = true;
  let activeField = null;
  let badge = null;
  let hideTimer = 0;
  const VOCAB_KEY = 'aardvark_dictation_vocab_v1';

  const isContextValid = () => {
    try { return typeof chrome !== 'undefined' && chrome.runtime && Boolean(chrome.runtime.id); }
    catch (e) { return false; }
  };

  const getDeepActiveElement = () => {
    if (typeof SiteAdapters !== 'undefined' && typeof SiteAdapters.getDeepActiveElement === 'function') {
      return SiteAdapters.getDeepActiveElement(document);
    }
    let cur = document.activeElement;
    let d = 0;
    while (cur && cur.shadowRoot && cur.shadowRoot.activeElement && d++ < 10) {
      cur = cur.shadowRoot.activeElement;
    }
    return cur;
  };

  const showBadgeToast = (msg, accent = '#f59e0b', ms = 4200) => {
    const old = document.getElementById('__aardvark_badge_toast__');
    if (old) old.remove();
    const t = document.createElement('div');
    t.id = '__aardvark_badge_toast__';
    t.setAttribute('data-style-exclude', 'true');
    t.setAttribute('data-aardvark-ignore', 'true');
    t.style.cssText = `position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:9px 14px;border-radius:10px;background:rgba(15,23,42,0.96);border:1.5px solid ${accent};color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;font-size:12.5px;font-weight:600;box-shadow:0 12px 32px rgba(0,0,0,0.75);pointer-events:none;`;
    t.textContent = msg;
    (document.body || document.documentElement).appendChild(t);
    setTimeout(() => t.remove(), ms);
  };

  const cleanupOrphanedBadge = () => {
    if (badge && badge.isConnected) badge.remove();
    badge = null;
    activeField = null;
  };

  const getVocabStore = () => {
    if (!isContextValid() || !chrome.storage) return null;
    return chrome.storage.sync || chrome.storage.local || null;
  };

  const pushVocabToPage = (payload) => {
    if (!payload || typeof payload !== 'object') return;
    try {
      window.postMessage({
        type: 'AARDVARK_VOCAB_DATA',
        rules: Array.isArray(payload.rules) ? payload.rules : [],
        meta: Array.isArray(payload.meta) ? payload.meta : []
      }, '*');
    } catch (_) {}
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || !event.data.type) return;
    const store = getVocabStore();
    if (!store) return;

    if (event.data.type === 'AARDVARK_VOCAB_LOAD') {
      store.get([VOCAB_KEY], (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res[VOCAB_KEY]) pushVocabToPage(res[VOCAB_KEY]);
      });
    } else if (event.data.type === 'AARDVARK_VOCAB_SAVE') {
      const rules = Array.isArray(event.data.rules) ? event.data.rules.slice(0, 200) : [];
      const meta = Array.isArray(event.data.meta) ? event.data.meta.slice(0, 200) : [];
      store.set({ [VOCAB_KEY]: { rules, meta, updatedAt: Date.now() } }, () => {
        if (chrome.runtime.lastError) {}
      });
    }
  });

  if (isContextValid() && chrome.storage?.local) {
    chrome.storage.local.get(['aardvark_dictation_badge'], (res) => {
      if (res && Object.prototype.hasOwnProperty.call(res, 'aardvark_dictation_badge')) {
        enabled = Boolean(res.aardvark_dictation_badge);
      }
      if (!enabled) hideBadge();
    });
    chrome.storage.onChanged?.addListener((changes) => {
      if (changes && changes.aardvark_dictation_badge) {
        enabled = Boolean(changes.aardvark_dictation_badge.newValue);
        if (!enabled) hideBadge();
      }
      if (changes && changes[VOCAB_KEY] && changes[VOCAB_KEY].newValue) {
        pushVocabToPage(changes[VOCAB_KEY].newValue);
      }
    });
  }

  function findEditable(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.closest?.('[data-aardvark-ignore], [data-style-exclude], .ls-root, .ls-shell, .aardvark-inline-dictation-host, #aardvark-mic-pill')) {
      return null;
    }
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA') return el.disabled || el.readOnly ? null : el;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      if (!['text', 'search', 'email', 'url', ''].includes(t)) return null;
      return el.disabled || el.readOnly ? null : el;
    }
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('contenteditable') === '') {
      let top = el;
      while (top.parentElement && (top.parentElement.isContentEditable || top.parentElement.getAttribute?.('contenteditable') === 'true')) {
        top = top.parentElement;
      }
      return top.closest?.('[data-aardvark-ignore], .ls-root, .ls-shell') ? null : top;
    }
    if (el.getAttribute?.('role') === 'textbox') {
      return el;
    }
    return null;
  }

  function syncBadgeMeta(b) {
    if (!b) return;
    const adapter = (typeof SiteAdapters !== 'undefined')
      ? SiteAdapters.resolve(location.hostname, location.pathname)
      : null;
    const isGrok = Boolean(activeField && typeof SiteAdapters !== 'undefined' && SiteAdapters.isGrokComposerEl?.(activeField));
    const name = isGrok ? 'Grok' : (adapter && adapter.id !== 'generic' ? adapter.name : '');
    const accent = isGrok ? 'rgba(148,163,184,0.88)' : (adapter?.accent || 'rgba(0,242,254,0.65)');
    b.title = name ? `Lattice Dictate · ${name} (Alt+Shift+D)` : 'Lattice Dictate in this field (Alt+Shift+D)';
    b.style.borderColor = accent;
  }

  function ensureBadge() {
    if (!isContextValid()) {
      cleanupOrphanedBadge();
      return null;
    }
    if (badge && badge.isConnected) {
      syncBadgeMeta(badge);
      return badge;
    }
    document.querySelectorAll('#aardvark-mic-pill[data-luno-ext="true"]').forEach(el => {
      if (el !== badge) el.remove();
    });
    badge = document.createElement('button');
    badge.id = 'aardvark-mic-pill';
    badge.type = 'button';
    badge.setAttribute('data-luno-ext', 'true');
    badge.setAttribute('data-style-exclude', 'true');
    badge.setAttribute('data-aardvark-ignore', 'true');
    badge.textContent = '🎙️';
    badge.style.cssText = [
      'position:fixed',
      'z-index:2147483638',
      'width:26px',
      'height:26px',
      'padding:0',
      'margin:0',
      'display:none',
      'align-items:center',
      'justify-content:center',
      'border-radius:999px',
      'border:1.3px solid rgba(0,242,254,0.65)',
      'background:rgba(8,12,23,0.88)',
      'color:#00f2fe',
      'font-size:13px',
      'line-height:1',
      'cursor:pointer',
      'backdrop-filter:blur(8px)',
      'box-shadow:0 4px 14px rgba(0,0,0,0.45),0 0 12px rgba(0,242,254,0.22)',
      'opacity:0.84',
      'transition:opacity 160ms ease,transform 160ms cubic-bezier(0.16,1,0.3,1),box-shadow 160ms ease'
    ].join(';');
    syncBadgeMeta(badge);

    badge.addEventListener('pointerenter', () => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
      badge.style.opacity = '1';
      badge.style.transform = 'scale(1.1)';
      badge.style.boxShadow = '0 6px 18px rgba(0,0,0,0.55), 0 0 18px rgba(0,242,254,0.48)';
    });
    badge.addEventListener('pointerleave', () => {
      badge.style.opacity = '0.84';
      badge.style.transform = 'scale(1)';
      badge.style.boxShadow = '0 4px 14px rgba(0,0,0,0.45), 0 0 12px rgba(0,242,254,0.22)';
    });
    badge.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    badge.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    badge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isContextValid()) {
        cleanupOrphanedBadge();
        showBadgeToast('🔄 LunoExtension was reloaded — refresh this page (Cmd+R) to reconnect dictation');
        return;
      }
      const targetField = (activeField && activeField.isConnected)
        ? activeField
        : findEditable(getDeepActiveElement());
      if (targetField && targetField.isConnected) {
        window.__aardvarkPendingTargetEl = targetField;
        window.__aardvarkPendingTargetAt = Date.now();
        try { targetField.focus({ preventScroll: true }); } catch (_) {}
      }
      hideBadge();
      try {
        chrome.runtime.sendMessage({ action: 'injectDictationHere' }, (resp) => {
          const err = chrome.runtime?.lastError?.message || (resp && resp.ok === false ? resp.error : null);
          if (err) {
            showBadgeToast('⚠️ Dictation launch failed: ' + err, '#ef4444', 5200);
            if (activeField && activeField.isConnected) positionBadge();
          }
        });
      } catch (err) {
        cleanupOrphanedBadge();
        showBadgeToast('🔄 LunoExtension context reset — refresh this page (Cmd+R)');
      }
    });

    (document.body || document.documentElement).appendChild(badge);
    return badge;
  }

  function positionBadge() {
    if (!isContextValid()) {
      cleanupOrphanedBadge();
      return;
    }
    if (!enabled || !activeField || !activeField.isConnected) {
      hideBadge();
      return;
    }
    if (document.querySelector('.aardvark-inline-dictation-host')) {
      hideBadge();
      return;
    }
    const r = activeField.getBoundingClientRect();
    if (r.width < 110 || r.height < 14 || r.bottom < 0 || r.top > window.innerHeight) {
      hideBadge();
      return;
    }
    const b = ensureBadge();
    if (!b) return;
    const left = Math.max(6, Math.min(window.innerWidth - 34, Math.round(r.right - 30)));
    const topOffset = r.height < 40 ? Math.round((r.height - 26) / 2) : 6;
    const top = Math.max(6, Math.min(window.innerHeight - 32, Math.round(r.top + topOffset)));
    b.style.left = left + 'px';
    b.style.top = top + 'px';
    b.style.display = 'inline-flex';
  }

  function hideBadge() {
    if (badge) badge.style.display = 'none';
  }

  document.addEventListener('focusin', (e) => {
    if (!isContextValid()) {
      cleanupOrphanedBadge();
      return;
    }
    if (!enabled) return;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    const target = typeof e.composedPath === 'function' ? (e.composedPath()[0] || e.target) : e.target;
    const ed = findEditable(target);
    if (ed) {
      activeField = ed;
      positionBadge();
    } else {
      activeField = null;
      hideBadge();
    }
  }, true);

  document.addEventListener('focusout', (e) => {
    if (e.relatedTarget === badge) return;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!isContextValid()) {
        cleanupOrphanedBadge();
        return;
      }
      const cur = findEditable(getDeepActiveElement());
      if (!cur) {
        activeField = null;
        hideBadge();
      }
    }, 180);
  }, true);

  window.addEventListener('scroll', () => { if (activeField) positionBadge(); }, true);
  window.addEventListener('resize', () => { if (activeField) positionBadge(); });
})();