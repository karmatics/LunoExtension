class TargetTether {
  static _instance = null;

  static getInstance() {
    if (!this._instance) this._instance = new TargetTether();
    return this._instance;
  }

  constructor() {
    this.targetEl = null;
    this.sourceEl = null;
    this.pinBadge = null;
    this.svg = null;
    this.tetherPath = null;
    this._pickerCleanup = null;
    this._raf = 0;
    this._onScrollOrResize = () => this.scheduleSync();
  }

  static isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest?.('[data-aardvark-ignore], [data-style-exclude], .ls-root, .ls-shell, .aardvark-inline-dictation-host, #luno-target-pin-badge')) {
      return false;
    }
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA') return !el.disabled && !el.readOnly;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return ['text', 'search', 'email', 'url', ''].includes(t) && !el.disabled && !el.readOnly;
    }
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('contenteditable') === '') {
      return true;
    }
    if (el.getAttribute?.('role') === 'textbox') return true;
    return false;
  }

  static findEditable(startEl) {
    let el = startEl;
    let depth = 0;
    while (el && el.nodeType === 1 && depth < 10) {
      if (TargetTether.isEditable(el)) {
        if (el.isContentEditable) {
          let top = el;
          while (top.parentElement && (top.parentElement.isContentEditable || top.parentElement.getAttribute?.('contenteditable') === 'true')) {
            top = top.parentElement;
          }
          return top;
        }
        return el;
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  static getSiteAdapter(host = (typeof location !== 'undefined' ? location.hostname : '')) {
    const h = String(host || '').toLowerCase();
    if (h.includes('aistudio.google.com')) {
      return {
        name: 'Google AI Studio',
        preferredSelectors: ['textarea[aria-label*="prompt" i]', 'ms-autosize-textarea textarea', 'textarea', '[contenteditable="true"]'],
        submitSelectors: ['button[aria-label*="Run" i]', 'button.run-button']
      };
    }
    if (h.includes('quora.com')) {
      return {
        name: 'Quora',
        preferredSelectors: ['.doc[contenteditable="true"]', '[data-placeholder*="Write" i]', '[role="textbox"][contenteditable="true"]', '[contenteditable="true"]'],
        submitSelectors: ['button[aria-label*="Post" i]', 'button[aria-label*="Submit" i]']
      };
    }
    if (h.includes('mail.google.com')) {
      return {
        name: 'Gmail',
        preferredSelectors: ['div[aria-label="Message Body"][contenteditable="true"]', 'div[role="textbox"][contenteditable="true"]'],
        submitSelectors: ['div[aria-label^="Send" i][role="button"]']
      };
    }
    return {
      name: h || 'Generic Site',
      preferredSelectors: ['textarea:not([disabled]):not([readonly])', '[role="textbox"][contenteditable="true"]', '[contenteditable="true"]', 'input[type="text"]'],
      submitSelectors: ['button[type="submit"]']
    };
  }

  static writeToElement(el, text, opts = {}) {
    if (!el || !el.isConnected) return { ok: false, error: 'Target field is no longer on the page' };
    const mode = opts.mode || 'replace';
    const val = String(text ?? '');
    const tag = (el.tagName || '').toUpperCase();

    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      const nextVal = mode === 'append' && el.value ? `${el.value}${el.value.endsWith(' ') ? '' : ' '}${val}` : val;
      if (desc && typeof desc.set === 'function') desc.set.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, method: 'value-setter', length: nextVal.length };
    }

    try {
      el.focus({ preventScroll: true });
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        if (mode === 'append') range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const prefix = mode === 'append' && (el.innerText || '').trim() ? ' ' : '';
      const inserted = document.execCommand('insertText', false, prefix + val);
      if (!inserted || (mode === 'replace' && (el.innerText || '').trim() !== val.trim())) {
        el.textContent = mode === 'append' ? ((el.textContent || '') + prefix + val) : val;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }));
      }
      return { ok: true, method: 'contenteditable', length: val.length };
    } catch (err) {
      el.textContent = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { ok: true, method: 'fallback-textContent', length: val.length };
    }
  }

  _ensureOverlay() {
    if (!this.svg || !this.svg.isConnected) {
      const NS = 'http://www.w3.org/2000/svg';
      this.svg = document.createElementNS(NS, 'svg');
      this.svg.id = 'luno-target-tether-svg';
      this.svg.setAttribute('data-style-exclude', 'true');
      this.svg.setAttribute('style', 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483644;overflow:visible;');
      this.tetherPath = document.createElementNS(NS, 'path');
      this.tetherPath.setAttribute('fill', 'none');
      this.tetherPath.setAttribute('stroke', '#00f2fe');
      this.tetherPath.setAttribute('stroke-width', '2');
      this.tetherPath.setAttribute('stroke-dasharray', '6,4');
      this.tetherPath.setAttribute('opacity', '0.85');
      this.svg.appendChild(this.tetherPath);
      document.body.appendChild(this.svg);
    }

    if (!this.pinBadge || !this.pinBadge.isConnected) {
      const b = document.createElement('div');
      b.id = 'luno-target-pin-badge';
      b.setAttribute('data-style-exclude', 'true');
      b.setAttribute('data-aardvark-ignore', 'true');
      b.style.cssText = 'position:fixed;z-index:2147483645;display:none;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:rgba(8,12,23,0.94);border:1.5px solid #00f2fe;color:#e2e8f0;font-family:ui-monospace,monospace;font-size:11px;font-weight:700;box-shadow:0 6px 20px rgba(0,0,0,0.65),0 0 14px rgba(0,242,254,0.28);pointer-events:auto;';

      const label = document.createElement('span');
      label.textContent = '🎯 Target · Ready';
      this._pinLabel = label;

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = '✕';
      clearBtn.title = 'Unpin target field';
      clearBtn.style.cssText = 'background:transparent;border:none;color:#94a3b8;cursor:pointer;font:inherit;padding:0 2px;';
      clearBtn.onclick = (e) => { e.stopPropagation(); this.clearPin(); };

      b.append(label, clearBtn);
      document.body.appendChild(b);
      this.pinBadge = b;
    }
  }

  pinField(el, sourceEl = null) {
    if (!el || !el.isConnected) return false;
    this.targetEl = el;
    if (sourceEl) this.sourceEl = sourceEl;
    this._ensureOverlay();
    this._pinLabel.textContent = '🎯 Target · Ready';
    this.pinBadge.style.borderColor = '#00f2fe';
    window.addEventListener('scroll', this._onScrollOrResize, true);
    window.addEventListener('resize', this._onScrollOrResize);
    this.scheduleSync();
    return true;
  }

  setSourceElement(el) {
    this.sourceEl = el || null;
    this.scheduleSync();
  }

  clearPin() {
    this.targetEl = null;
    if (this.pinBadge) this.pinBadge.style.display = 'none';
    if (this.tetherPath) this.tetherPath.setAttribute('d', '');
    window.removeEventListener('scroll', this._onScrollOrResize, true);
    window.removeEventListener('resize', this._onScrollOrResize);
  }

  deliver(text, opts = {}) {
    if (!this.targetEl || !this.targetEl.isConnected) {
      return { ok: false, error: 'No pinned target field' };
    }
    const res = TargetTether.writeToElement(this.targetEl, text, opts);
    if (res.ok && this.pinBadge && this._pinLabel) {
      const verb = opts.pastVerb || 'Sent';
      this._pinLabel.textContent = `✓ ${verb}!`;
      this.pinBadge.style.borderColor = '#34d399';
      const origOutline = this.targetEl.style.outline;
      this.targetEl.style.outline = '2px solid #34d399';
      setTimeout(() => {
        if (this.targetEl?.isConnected) this.targetEl.style.outline = origOutline;
        if (this._pinLabel && this.targetEl) {
          this._pinLabel.textContent = '🎯 Target · Ready';
          this.pinBadge.style.borderColor = '#00f2fe';
        }
      }, 1500);
    }
    return res;
  }

  startPinDrop(onPinned = null) {
    if (this._pickerCleanup) this._pickerCleanup();

    const banner = document.createElement('div');
    banner.setAttribute('data-style-exclude', 'true');
    banner.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;background:rgba(8,12,23,0.96);border:1.5px solid #00f2fe;color:#f8fafc;font-family:ui-monospace,monospace;font-size:12px;font-weight:700;box-shadow:0 12px 32px rgba(0,0,0,0.75);';
    const msg = document.createElement('span');
    msg.textContent = '🎯 Click any text field to drop your dictation target pin (Esc to cancel)';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '✕ Cancel';
    cancel.style.cssText = 'background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:999px;padding:2px 9px;cursor:pointer;font:inherit;';
    banner.append(msg, cancel);

    const ring = document.createElement('div');
    ring.setAttribute('data-style-exclude', 'true');
    ring.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;display:none;border:2px solid #00f2fe;border-radius:6px;background:rgba(0,242,254,0.10);box-shadow:0 0 18px rgba(0,242,254,0.35);transition:all 60ms ease-out;';
    document.body.append(banner, ring);

    let hovered = null;
    const onMove = (e) => {
      hovered = TargetTether.findEditable(e.target);
      if (hovered) {
        const r = hovered.getBoundingClientRect();
        ring.style.display = 'block';
        ring.style.left = `${r.left - 3}px`;
        ring.style.top = `${r.top - 3}px`;
        ring.style.width = `${r.width + 6}px`;
        ring.style.height = `${r.height + 6}px`;
      } else {
        ring.style.display = 'none';
      }
    };
    const cleanup = () => {
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      banner.remove();
      ring.remove();
      this._pickerCleanup = null;
    };
    const onClick = (e) => {
      if (banner.contains(e.target)) return;
      const ed = hovered || TargetTether.findEditable(e.target);
      if (ed) {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        this.pinField(ed);
        if (typeof onPinned === 'function') onPinned(ed);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
    };
    cancel.onclick = (e) => { e.stopPropagation(); cleanup(); };

    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    this._pickerCleanup = cleanup;
  }

  scheduleSync() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.sync();
    });
  }

  sync() {
    if (!this.targetEl || !this.targetEl.isConnected) {
      if (this.pinBadge) this.pinBadge.style.display = 'none';
      if (this.tetherPath) this.tetherPath.setAttribute('d', '');
      return;
    }
    const tr = this.targetEl.getBoundingClientRect();
    if (tr.width < 10 || tr.height < 10 || tr.bottom < 0 || tr.top > window.innerHeight) {
      if (this.pinBadge) this.pinBadge.style.display = 'none';
      if (this.tetherPath) this.tetherPath.setAttribute('d', '');
      return;
    }
    if (this.pinBadge) {
      this.pinBadge.style.display = 'inline-flex';
      const bw = this.pinBadge.offsetWidth || 120;
      const left = Math.max(8, Math.min(window.innerWidth - bw - 8, tr.right - bw));
      const top = Math.max(8, tr.top - 26);
      this.pinBadge.style.left = `${Math.round(left)}px`;
      this.pinBadge.style.top = `${Math.round(top)}px`;
    }
    if (this.tetherPath && this.sourceEl && this.sourceEl.isConnected) {
      const sr = this.sourceEl.getBoundingClientRect();
      const x1 = sr.left + sr.width / 2;
      const y1 = sr.bottom;
      const x2 = tr.left + tr.width / 2;
      const y2 = tr.top;
      const midY = (y1 + y2) / 2;
      this.tetherPath.setAttribute('d', `M ${x1.toFixed(1)},${y1.toFixed(1)} C ${x1.toFixed(1)},${midY.toFixed(1)} ${x2.toFixed(1)},${midY.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`);
    } else if (this.tetherPath) {
      this.tetherPath.setAttribute('d', '');
    }
  }
}

globalThis.TargetTether = TargetTether;
if (typeof module !== 'undefined' && module.exports) module.exports = TargetTether;