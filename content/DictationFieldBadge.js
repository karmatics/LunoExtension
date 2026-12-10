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
    return null;
  }

  function ensureBadge() {
    if (badge && badge.isConnected) return badge;
    badge = document.createElement('button');
    badge.id = 'aardvark-mic-pill';
    badge.type = 'button';
    badge.setAttribute('data-style-exclude', 'true');
    badge.setAttribute('data-aardvark-ignore', 'true');
    badge.title = 'Lattice Dictate in this field (Alt+Shift+D)';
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
      'opacity:0.78',
      'transition:opacity 160ms ease,transform 160ms cubic-bezier(0.16,1,0.3,1),box-shadow 160ms ease'
    ].join(';');

    badge.addEventListener('pointerenter', () => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
      badge.style.opacity = '1';
      badge.style.transform = 'scale(1.1)';
      badge.style.boxShadow = '0 6px 18px rgba(0,0,0,0.55), 0 0 18px rgba(0,242,254,0.48)';
    });
    badge.addEventListener('pointerleave', () => {
      badge.style.opacity = '0.78';
      badge.style.transform = 'scale(1)';
      badge.style.boxShadow = '0 4px 14px rgba(0,0,0,0.45), 0 0 12px rgba(0,242,254,0.22)';
    });
    badge.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    badge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeField && activeField.isConnected) {
        try { activeField.focus({ preventScroll: true }); } catch (_) {}
      }
      hideBadge();
      if (isContextValid()) {
        chrome.runtime.sendMessage({ action: 'injectDictationHere' }, () => {
          if (chrome.runtime.lastError) {}
        });
      }
    });

    (document.body || document.documentElement).appendChild(badge);
    return badge;
  }

  function positionBadge() {
    if (!enabled || !activeField || !activeField.isConnected) {
      hideBadge();
      return;
    }
    if (document.querySelector('.aardvark-inline-dictation-host')) {
      hideBadge();
      return;
    }
    const r = activeField.getBoundingClientRect();
    if (r.width < 110 || r.height < 22 || r.bottom < 0 || r.top > window.innerHeight) {
      hideBadge();
      return;
    }
    const b = ensureBadge();
    const left = Math.max(6, Math.min(window.innerWidth - 32, Math.round(r.right - 32)));
    const top = Math.max(6, Math.min(window.innerHeight - 32, Math.round(r.top + 6)));
    b.style.left = left + 'px';
    b.style.top = top + 'px';
    b.style.display = 'inline-flex';
  }

  function hideBadge() {
    if (badge) badge.style.display = 'none';
  }

  document.addEventListener('focusin', (e) => {
    if (!enabled) return;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    const ed = findEditable(e.target);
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
      const cur = findEditable(document.activeElement);
      if (!cur) {
        activeField = null;
        hideBadge();
      }
    }, 180);
  }, true);

  window.addEventListener('scroll', () => { if (activeField) positionBadge(); }, true);
  window.addEventListener('resize', () => { if (activeField) positionBadge(); });
})();