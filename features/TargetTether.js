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
    this.targetRing = null;
    this.caretBeacon = null;
    this.svg = null;
    this.tetherGlowPath = null;
    this.tetherPath = null;
    this.startDot = null;
    this.endDot = null;
    this._visualTether = null;
    this._pickerCleanup = null;
    this._raf = 0;
    this._onScrollOrResize = () => this.scheduleSync();
    this._listenersAttached = false;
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

  static getSiteAdapter(
      host = (typeof location !== 'undefined' ? location.hostname : ''),
      pathname = (typeof location !== 'undefined' ? location.pathname : '')
    ) {
      if (typeof SiteAdapters !== 'undefined' && typeof SiteAdapters.resolve === 'function') {
        return SiteAdapters.resolve(host, pathname);
      }
      const h = String(host || '').toLowerCase();
      return {
        id: 'generic',
        name: h || 'Generic Site',
        preferredSelectors: ['textarea:not([disabled]):not([readonly])', '[role="textbox"][contenteditable="true"]', '[contenteditable="true"]', 'input[type="text"]'],
        submitSelectors: ['button[type="submit"]']
      };
    }

  static writeToElement(el, text, opts = {}) {
      if (!el || !el.isConnected) return { ok: false, verified: false, error: 'Target field is no longer on the page' };
      const mode = opts.mode || 'replace';
      const val = String(text ?? '');
      const tag = (el.tagName || '').toUpperCase();

      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        let nextVal = val;
        if (mode === 'caret' && typeof el.selectionStart === 'number') {
          const s = el.selectionStart;
          const e = el.selectionEnd ?? s;
          const cur = el.value || '';
          const needSpace = s > 0 && !/\s$/.test(cur.slice(0, s)) && val && !/^[.,!?;:\s]/.test(val);
          nextVal = cur.slice(0, s) + (needSpace ? ' ' : '') + val + cur.slice(e);
        } else if (mode === 'append' && el.value) {
          nextVal = `${el.value}${el.value.endsWith(' ') ? '' : ' '}${val}`;
        }
        if (desc && typeof desc.set === 'function') desc.set.call(el, nextVal);
        else el.value = nextVal;
        try {
          el.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            composed: true,
            inputType: nextVal ? 'insertText' : 'deleteContentBackward',
            data: nextVal || null
          }));
        } catch (_) {
          el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        }
        el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return { ok: true, verified: true, method: 'value-setter', framework: 'native', length: nextVal.length };
      }

      const framework = (typeof SiteAdapters !== 'undefined' && typeof SiteAdapters.detectFramework === 'function')
        ? SiteAdapters.detectFramework(el)
        : (el.classList?.contains('doc') ? 'quora-doc' : 'contenteditable');
      const isQuoraDoc = framework === 'quora-doc';
      const isRichFramework = Boolean(
        isQuoraDoc ||
        framework === 'prosemirror' ||
        framework === 'lexical' ||
        framework === 'draftjs' ||
        el.matches?.('.doc, .public-DraftEditor-content, .ProseMirror, [data-lexical-editor]') ||
        el.querySelector?.('[data-contents="true"], [data-lexical-text="true"], [data-block], .section')
      );

      const norm = (s) => String(s || '').replace(/[\u200B\r\n\s]+/g, ' ').trim();
      const targetNorm = norm(val);
      const readNorm = () => norm(el.innerText || el.textContent || '');
      const verifyLanded = () => {
        const afterNorm = readNorm();
        if (!targetNorm) return !afterNorm || mode !== 'replace';
        if (mode === 'replace') {
          return afterNorm === targetNorm;
        }
        const head = targetNorm.slice(0, Math.min(20, targetNorm.length));
        const tail = targetNorm.slice(-Math.min(16, targetNorm.length));
        return afterNorm.includes(head) && afterNorm.includes(tail);
      };

      if (mode === 'replace' && targetNorm && readNorm() === targetNorm) {
        return { ok: true, verified: true, method: 'already-synced', framework, mode, length: val.length };
      }

      const placeQuoraEndCaret = (range) => {
        const contents = el.querySelectorAll('.section > .span > .content');
        const lastContent = contents.length ? contents[contents.length - 1] : null;
        if (lastContent) {
          const lastChild = lastContent.lastChild;
          if (lastChild && lastChild.nodeType === 3) {
            range.setStart(lastChild, lastChild.textContent.length);
            range.collapse(true);
            return true;
          }
          range.selectNodeContents(lastContent);
          range.collapse(false);
          return true;
        }
        const sections = el.querySelectorAll('.section');
        if (sections.length) {
          range.selectNodeContents(sections[sections.length - 1]);
          range.collapse(false);
          return true;
        }
        return false;
      };

      const notifySelectionChange = () => {
        try { document.dispatchEvent(new Event('selectionchange')); } catch (_) {}
      };

      const selectAllForReplace = (sel) => {
        if (!sel) return;
        if (framework === 'prosemirror' || framework === 'lexical' || framework === 'draftjs') {
          try {
            const ok = document.execCommand('selectAll', false);
            if (ok && sel.rangeCount > 0) {
              const r = sel.getRangeAt(0);
              if (el.contains(r.commonAncestorContainer)) {
                notifySelectionChange();
                return;
              }
            }
          } catch (_) {}
        }
        const range = document.createRange();
        const contentTarget = (isQuoraDoc && el.querySelectorAll('.section').length === 1)
          ? (el.querySelector('.section > .span > .content') || el.querySelector('.section') || el)
          : el;
        range.selectNodeContents(contentTarget);
        sel.removeAllRanges();
        sel.addRange(range);
        notifySelectionChange();
      };

      const clearForReplace = (sel) => {
        if (!readNorm()) return true;
        selectAllForReplace(sel);
        document.execCommand('delete', false);
        if (!readNorm()) return true;
        selectAllForReplace(sel);
        try {
          el.dispatchEvent(new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteContentBackward'
          }));
        } catch (_) {}
        if (!readNorm()) return true;
        document.execCommand('forwardDelete', false);
        return !readNorm();
      };

      try {
        el.focus({ preventScroll: true });
        const sel = window.getSelection();
        let payload = val;

        if (sel) {
          let usedSaved = false;
          if (mode === 'caret' && opts.savedRange) {
            try {
              const sc = opts.savedRange.startContainer;
              const safeForQuora = !isQuoraDoc || (sc !== el && Boolean((sc.nodeType === 1 ? sc : sc.parentElement)?.closest?.('.section')));
              if (sc && sc.isConnected && el.contains(sc) && safeForQuora) {
                sel.removeAllRanges();
                sel.addRange(opts.savedRange.cloneRange());
                notifySelectionChange();
                usedSaved = true;
              }
            } catch (_) {}
          }
          if (!usedSaved) {
            if (mode === 'replace') {
              selectAllForReplace(sel);
            } else {
              const range = document.createRange();
              if (isQuoraDoc && placeQuoraEndCaret(range)) {
                sel.removeAllRanges();
                sel.addRange(range);
              } else {
                range.selectNodeContents(el);
                range.collapse(false);
                sel.removeAllRanges();
                sel.addRange(range);
              }
              notifySelectionChange();
            }
          }
        }

        if (mode === 'replace' && !val) {
          const cleared = clearForReplace(sel);
          if (cleared || verifyLanded()) {
            return { ok: true, verified: true, method: 'contenteditable-delete', framework, mode, length: 0 };
          }
        }

        if (mode === 'append' || mode === 'caret') {
          const existingTxt = (el.innerText || '').trim();
          if (existingTxt && val && !/^[.,!?;:\s]/.test(val)) {
            const needLeadingSpace = mode === 'append' || !/\s$/.test(existingTxt);
            payload = (needLeadingSpace ? ' ' : '') + val;
          }
        }

        const dispatchPaste = () => {
          if (typeof ClipboardEvent === 'undefined' || typeof DataTransfer === 'undefined') return false;
          const dt = new DataTransfer();
          dt.setData('text/plain', payload);
          const pasteEvt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
          el.dispatchEvent(pasteEvt);
          return verifyLanded();
        };

        if (framework === 'lexical') {
          if (mode === 'replace') {
            const wasEmpty = clearForReplace(sel);
            if (!wasEmpty) {
              selectAllForReplace(sel);
              const ok = document.execCommand('insertText', false, payload) && verifyLanded();
              return { ok, verified: ok, method: 'lexical-replace-insert', framework, mode, length: val.length };
            }
          }
          if (!payload) {
            return { ok: verifyLanded(), verified: verifyLanded(), method: 'lexical-clear', framework, mode, length: 0 };
          }
          if (dispatchPaste()) {
            return { ok: true, verified: true, method: 'lexical-paste', framework, mode, length: val.length };
          }
          if (mode === 'replace' && !readNorm()) {
            if (document.execCommand('insertText', false, payload) && verifyLanded()) {
              return { ok: true, verified: true, method: 'lexical-insert', framework, mode, length: val.length };
            }
          }
          const ok = verifyLanded();
          return { ok, verified: ok, method: 'lexical-unverified', framework, mode, length: val.length };
        }

        const preferPasteFirst = Boolean(
          payload && (
            framework === 'draftjs' ||
            (framework === 'prosemirror' && payload.includes('\n'))
          )
        );

        if (preferPasteFirst) {
          if (mode === 'replace') clearForReplace(sel);
          if (dispatchPaste()) {
            return { ok: true, verified: true, method: 'contenteditable-paste', framework, mode, length: val.length };
          }
          if (mode === 'replace' && sel) selectAllForReplace(sel);
        }

        const inserted = document.execCommand('insertText', false, payload);
        if (inserted && verifyLanded()) {
          return { ok: true, verified: true, method: 'contenteditable-execCommand', framework, mode, length: val.length };
        }

        if (mode === 'replace' && sel) {
          const cleared = clearForReplace(sel);
          if (payload && cleared) {
            if (dispatchPaste()) {
              return { ok: true, verified: true, method: 'contenteditable-clear-paste', framework, mode, length: val.length };
            }
            if (!readNorm() && document.execCommand('insertText', false, payload) && verifyLanded()) {
              return { ok: true, verified: true, method: 'contenteditable-clear-insert', framework, mode, length: val.length };
            }
          } else if (!payload && verifyLanded()) {
            return { ok: true, verified: true, method: 'contenteditable-clear-only', framework, mode, length: 0 };
          }
        }

        if (!preferPasteFirst && !readNorm() && dispatchPaste()) {
          return { ok: true, verified: true, method: 'contenteditable-paste', framework, mode, length: val.length };
        }

        if (!isRichFramework && mode === 'replace') {
          el.textContent = val;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }));
          const ok = verifyLanded();
          return { ok, verified: ok, method: 'fallback-textContent', framework, mode, length: val.length };
        }

        const finalOk = verifyLanded();
        return { ok: finalOk, verified: finalOk, method: 'contenteditable-unverified', framework, mode, length: val.length };
      } catch (err) {
        if (!isRichFramework && mode === 'replace') {
          el.textContent = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const ok = verifyLanded();
        return { ok, verified: ok, method: 'fallback-safe', framework, mode, length: val.length, error: err?.message || String(err) };
      }
    }

  static _computeBezier(sr, tr) {
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const scx = sr.left + sr.width / 2;
    const scy = sr.top + sr.height / 2;
    const tcx = tr.left + tr.width / 2;
    const tcy = tr.top + tr.height / 2;

    const gapAbove = tr.top - sr.bottom;
    const gapBelow = sr.top - tr.bottom;
    const gapRight = sr.left - tr.right;
    const gapLeft = tr.left - sr.right;

    let x1, y1, x2, y2, cx1, cy1, cx2, cy2, side;

    if (gapAbove >= -8) {
      side = 'above';
      x1 = clamp(tcx, sr.left + Math.min(28, sr.width * 0.25), sr.right - Math.min(28, sr.width * 0.25));
      y1 = sr.bottom;
      x2 = tcx;
      y2 = tr.top;
      const dy = Math.max(44, Math.abs(y2 - y1) * 0.54);
      cx1 = x1; cy1 = y1 + dy;
      cx2 = x2; cy2 = y2 - dy;
    } else if (gapBelow >= -8) {
      side = 'below';
      x1 = clamp(tcx, sr.left + Math.min(28, sr.width * 0.25), sr.right - Math.min(28, sr.width * 0.25));
      y1 = sr.top;
      x2 = tcx;
      y2 = tr.bottom;
      const dy = Math.max(44, Math.abs(y2 - y1) * 0.54);
      cx1 = x1; cy1 = y1 - dy;
      cx2 = x2; cy2 = y2 + dy;
    } else if (gapRight >= -8) {
      side = 'right';
      x1 = sr.left;
      y1 = clamp(tcy, sr.top + Math.min(22, sr.height * 0.25), sr.bottom - Math.min(22, sr.height * 0.25));
      x2 = tr.right;
      y2 = tcy;
      const dx = Math.max(44, Math.abs(x2 - x1) * 0.54);
      cx1 = x1 - dx; cy1 = y1;
      cx2 = x2 + dx; cy2 = y2;
    } else if (gapLeft >= -8) {
      side = 'left';
      x1 = sr.right;
      y1 = clamp(tcy, sr.top + Math.min(22, sr.height * 0.25), sr.bottom - Math.min(22, sr.height * 0.25));
      x2 = tr.left;
      y2 = tcy;
      const dx = Math.max(44, Math.abs(x2 - x1) * 0.54);
      cx1 = x1 + dx; cy1 = y1;
      cx2 = x2 - dx; cy2 = y2;
    } else {
      side = 'overlap';
      const rightSide = scx <= tcx;
      x1 = rightSide ? sr.right : sr.left;
      y1 = clamp(tcy, sr.top + 18, sr.bottom - 18);
      x2 = tcx;
      y2 = tr.top;
      const bowX = rightSide ? 48 : -48;
      cx1 = x1 + bowX; cy1 = y1;
      cx2 = x2; cy2 = y2 - 42;
    }

    const d = `M ${x1.toFixed(1)},${y1.toFixed(1)} C ${cx1.toFixed(1)},${cy1.toFixed(1)} ${cx2.toFixed(1)},${cy2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
    return { side, d, x1, y1, x2, y2 };
  }

  _injectStyles() {
    if (typeof document === 'undefined' || document.getElementById('luno-target-tether-styles')) return;
    const style = document.createElement('style');
    style.id = 'luno-target-tether-styles';
    style.textContent = `
      @keyframes lunoTetherFlow {
        from { stroke-dashoffset: 24; }
        to { stroke-dashoffset: 0; }
      }
      @keyframes lunoCaretPulse {
        0%, 100% { opacity: 1; transform: scaleY(1); }
        50% { opacity: 0.45; transform: scaleY(0.92); }
      }
      #luno-target-tether-svg .luno-tether-core {
        animation: lunoTetherFlow 0.9s linear infinite;
      }
      #luno-target-caret-beacon {
        animation: lunoCaretPulse 1.15s ease-in-out infinite;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  _ensureListeners() {
    if (this._listenersAttached || typeof window === 'undefined') return;
    this._listenersAttached = true;
    window.addEventListener('scroll', this._onScrollOrResize, true);
    window.addEventListener('resize', this._onScrollOrResize);
  }

  _maybeDetachListeners() {
    if (!this._listenersAttached) return;
    if (this.targetEl || this._visualTether) return;
    this._listenersAttached = false;
    window.removeEventListener('scroll', this._onScrollOrResize, true);
    window.removeEventListener('resize', this._onScrollOrResize);
  }

  _ensureOverlay() {
    this._injectStyles();
    if (!this.svg || !this.svg.isConnected) {
      const NS = 'http://www.w3.org/2000/svg';
      this.svg = document.createElementNS(NS, 'svg');
      this.svg.id = 'luno-target-tether-svg';
      this.svg.setAttribute('data-style-exclude', 'true');
      this.svg.setAttribute('data-aardvark-ignore', 'true');
      this.svg.setAttribute('style', 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483639;overflow:visible;');

      this.tetherGlowPath = document.createElementNS(NS, 'path');
      this.tetherGlowPath.setAttribute('fill', 'none');
      this.tetherGlowPath.setAttribute('stroke', '#00f2fe');
      this.tetherGlowPath.setAttribute('stroke-width', '7');
      this.tetherGlowPath.setAttribute('stroke-linecap', 'round');
      this.tetherGlowPath.setAttribute('opacity', '0.22');

      this.tetherPath = document.createElementNS(NS, 'path');
      this.tetherPath.setAttribute('class', 'luno-tether-core');
      this.tetherPath.setAttribute('fill', 'none');
      this.tetherPath.setAttribute('stroke', '#00f2fe');
      this.tetherPath.setAttribute('stroke-width', '2.2');
      this.tetherPath.setAttribute('stroke-linecap', 'round');
      this.tetherPath.setAttribute('stroke-dasharray', '7 5');
      this.tetherPath.setAttribute('opacity', '0.92');

      this.startDot = document.createElementNS(NS, 'circle');
      this.startDot.setAttribute('r', '4.2');
      this.startDot.setAttribute('fill', '#00f2fe');
      this.startDot.setAttribute('opacity', '0');

      this.endDot = document.createElementNS(NS, 'circle');
      this.endDot.setAttribute('r', '5.2');
      this.endDot.setAttribute('fill', '#00f2fe');
      this.endDot.setAttribute('stroke', '#070a13');
      this.endDot.setAttribute('stroke-width', '1.6');
      this.endDot.setAttribute('opacity', '0');

      this.svg.append(this.tetherGlowPath, this.tetherPath, this.startDot, this.endDot);
      document.body.appendChild(this.svg);
    }

    if (!this.targetRing || !this.targetRing.isConnected) {
      const ring = document.createElement('div');
      ring.id = 'luno-target-ring';
      ring.setAttribute('data-style-exclude', 'true');
      ring.setAttribute('data-aardvark-ignore', 'true');
      ring.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483638;display:none;border:2px dashed #00f2fe;border-radius:8px;background:rgba(0,242,254,0.06);box-shadow:0 0 18px rgba(0,242,254,0.26);box-sizing:border-box;transition:opacity 140ms ease;';
      document.body.appendChild(ring);
      this.targetRing = ring;
    }

    if (!this.caretBeacon || !this.caretBeacon.isConnected) {
      const c = document.createElement('div');
      c.id = 'luno-target-caret-beacon';
      c.setAttribute('data-style-exclude', 'true');
      c.setAttribute('data-aardvark-ignore', 'true');
      c.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483639;display:none;width:3px;border-radius:999px;background:#00f2fe;box-shadow:0 0 10px #00f2fe,0 0 18px rgba(0,242,254,0.65);';
      document.body.appendChild(c);
      this.caretBeacon = c;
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

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.textContent = '✕';
      actionBtn.title = 'Unpin target field';
      actionBtn.style.cssText = 'background:transparent;border:none;color:#94a3b8;cursor:pointer;font:inherit;padding:0 2px;';
      actionBtn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
      actionBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this._visualTether && typeof this._visualTether.onSnapBack === 'function') {
          this._visualTether.onSnapBack();
        } else {
          this.clearPin();
        }
      };
      this._pinActionBtn = actionBtn;

      b.append(label, actionBtn);
      document.body.appendChild(b);
      this.pinBadge = b;
    }
  }

  _getCaretRect(range, targetEl) {
    if (!range) return null;
    try {
      const sc = range.startContainer;
      if (!sc || !sc.isConnected || (targetEl && !targetEl.contains(sc))) return null;
      const rects = range.getClientRects?.();
      if (rects && rects.length) {
        const r = rects[0];
        if (r.height > 2) return { left: r.left, top: r.top, right: Math.max(r.right, r.left + 3), bottom: r.bottom, width: Math.max(3, r.width), height: r.height };
      }
      const br = range.getBoundingClientRect?.();
      if (br && (br.height > 2 || br.top > 0 || br.left > 0)) {
        return { left: br.left, top: br.top, right: Math.max(br.right, br.left + 3), bottom: Math.max(br.bottom, br.top + 18), width: Math.max(3, br.width), height: Math.max(18, br.height) };
      }
      const el = sc.nodeType === 1 ? sc : sc.parentElement;
      if (el && el.isConnected) {
        const er = el.getBoundingClientRect();
        if (er.height > 4) return { left: er.left, top: er.top, right: er.left + 3, bottom: er.top + Math.min(22, er.height), width: 3, height: Math.min(22, er.height) };
      }
    } catch (_) {}
    return null;
  }

  _hideAllVisuals() {
    if (this.pinBadge) this.pinBadge.style.display = 'none';
    if (this.targetRing) this.targetRing.style.display = 'none';
    if (this.caretBeacon) this.caretBeacon.style.display = 'none';
    if (this.tetherPath) this.tetherPath.setAttribute('d', '');
    if (this.tetherGlowPath) this.tetherGlowPath.setAttribute('d', '');
    if (this.startDot) this.startDot.setAttribute('opacity', '0');
    if (this.endDot) this.endDot.setAttribute('opacity', '0');
  }

  attachVisualTether(targetEl, sourceEl, opts = {}) {
    if (!targetEl || !sourceEl) return false;
    this._visualTether = {
      targetEl,
      sourceEl,
      accent: opts.accent || '#00f2fe',
      savedRange: opts.savedRange || null,
      isRichCaret: Boolean(opts.isRichCaret),
      isDragged: Boolean(opts.isDragged),
      label: opts.label || '🎯 Linked',
      onSnapBack: typeof opts.onSnapBack === 'function' ? opts.onSnapBack : null
    };
    this._ensureOverlay();
    this._ensureListeners();
    this.scheduleSync();
    return true;
  }

  updateVisualTether(patch = {}) {
    if (!this._visualTether) return false;
    Object.assign(this._visualTether, patch);
    this.scheduleSync();
    return true;
  }

  detachVisualTether(sourceEl = null) {
    if (!this._visualTether) return;
    if (sourceEl && this._visualTether.sourceEl !== sourceEl) return;
    this._visualTether = null;
    if (!this.targetEl) {
      this._hideAllVisuals();
      this._maybeDetachListeners();
    } else {
      this.scheduleSync();
    }
  }

  pinField(el, sourceEl = null) {
    if (!el || !el.isConnected) return false;
    this.targetEl = el;
    if (sourceEl) this.sourceEl = sourceEl;
    this._ensureOverlay();
    this._pinLabel.textContent = '🎯 Target · Ready';
    this._pinActionBtn.textContent = '✕';
    this._pinActionBtn.title = 'Unpin target field';
    this.pinBadge.style.borderColor = '#00f2fe';
    this._ensureListeners();
    this.scheduleSync();
    return true;
  }

  setSourceElement(el) {
    this.sourceEl = el || null;
    this.scheduleSync();
  }

  clearPin() {
    this.targetEl = null;
    if (!this._visualTether) {
      this._hideAllVisuals();
      this._maybeDetachListeners();
    } else {
      this.scheduleSync();
    }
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

  _paintCurve(sr, tr, accent) {
    const curve = TargetTether._computeBezier(sr, tr);
    this.tetherGlowPath.setAttribute('stroke', accent);
    this.tetherGlowPath.setAttribute('d', curve.d);
    this.tetherPath.setAttribute('stroke', accent);
    this.tetherPath.setAttribute('d', curve.d);
    this.startDot.setAttribute('cx', curve.x1.toFixed(1));
    this.startDot.setAttribute('cy', curve.y1.toFixed(1));
    this.startDot.setAttribute('fill', accent);
    this.startDot.setAttribute('opacity', '0.95');
    this.endDot.setAttribute('cx', curve.x2.toFixed(1));
    this.endDot.setAttribute('cy', curve.y2.toFixed(1));
    this.endDot.setAttribute('fill', accent);
    this.endDot.setAttribute('opacity', '1');
  }

  sync() {
    const vt = this._visualTether;
    const usingVisual = Boolean(vt && vt.targetEl?.isConnected && vt.sourceEl?.isConnected);
    const activeTarget = usingVisual ? vt.targetEl : this.targetEl;
    const activeSource = usingVisual ? vt.sourceEl : this.sourceEl;
    const accent = usingVisual ? (vt.accent || '#00f2fe') : '#00f2fe';

    if (!activeTarget || !activeTarget.isConnected) {
      this._hideAllVisuals();
      return;
    }

    const tr = activeTarget.getBoundingClientRect();
    if (tr.width < 10 || tr.height < 10 || tr.bottom < 0 || tr.top > window.innerHeight) {
      this._hideAllVisuals();
      return;
    }

    if (usingVisual) {
      const sr = activeSource.getBoundingClientRect();
      const caretRect = vt.isRichCaret ? this._getCaretRect(vt.savedRange, activeTarget) : null;
      const anchorRect = caretRect || tr;

      const separated = vt.isDragged ||
        (sr.bottom < tr.top - 4) ||
        (sr.top > tr.bottom + 4) ||
        (sr.right < tr.left - 4) ||
        (sr.left > tr.right + 4);

      const showCaretOnly = Boolean(caretRect && !separated);
      if (!separated && !showCaretOnly) {
        this._hideAllVisuals();
        return;
      }

      if (this.caretBeacon) {
        if (caretRect) {
          this.caretBeacon.style.display = 'block';
          this.caretBeacon.style.left = `${Math.round(caretRect.left)}px`;
          this.caretBeacon.style.top = `${Math.round(caretRect.top)}px`;
          this.caretBeacon.style.height = `${Math.max(16, Math.round(caretRect.height))}px`;
          this.caretBeacon.style.background = accent;
          this.caretBeacon.style.boxShadow = `0 0 10px ${accent}`;
        } else {
          this.caretBeacon.style.display = 'none';
        }
      }

      if (this.targetRing) {
        this.targetRing.style.display = separated ? 'block' : 'none';
        this.targetRing.style.left = `${Math.round(tr.left - 3)}px`;
        this.targetRing.style.top = `${Math.round(tr.top - 3)}px`;
        this.targetRing.style.width = `${Math.round(tr.width + 6)}px`;
        this.targetRing.style.height = `${Math.round(tr.height + 6)}px`;
        this.targetRing.style.borderColor = accent;
        this.targetRing.style.boxShadow = `0 0 18px ${accent}`;
      }

      if (separated) {
        this._paintCurve(sr, anchorRect, accent);
        if (this.pinBadge) {
          this._pinLabel.textContent = vt.label || '🎯 Linked';
          this._pinActionBtn.textContent = vt.onSnapBack ? '↩ Snap' : '';
          this._pinActionBtn.style.display = vt.onSnapBack ? 'inline' : 'none';
          this._pinActionBtn.style.color = accent;
          this._pinActionBtn.title = 'Snap dictation box back to this field';
          this.pinBadge.style.borderColor = accent;
          this.pinBadge.style.display = 'inline-flex';
          const bw = this.pinBadge.offsetWidth || 124;
          const left = Math.max(8, Math.min(window.innerWidth - bw - 8, tr.right - bw));
          const top = Math.max(8, tr.top - 26);
          this.pinBadge.style.left = `${Math.round(left)}px`;
          this.pinBadge.style.top = `${Math.round(top)}px`;
        }
      } else {
        if (this.tetherPath) this.tetherPath.setAttribute('d', '');
        if (this.tetherGlowPath) this.tetherGlowPath.setAttribute('d', '');
        if (this.startDot) this.startDot.setAttribute('opacity', '0');
        if (this.endDot) this.endDot.setAttribute('opacity', '0');
        if (this.pinBadge) this.pinBadge.style.display = 'none';
      }
      return;
    }

    if (this.caretBeacon) this.caretBeacon.style.display = 'none';
    if (this.targetRing) {
      this.targetRing.style.display = 'block';
      this.targetRing.style.left = `${Math.round(tr.left - 3)}px`;
      this.targetRing.style.top = `${Math.round(tr.top - 3)}px`;
      this.targetRing.style.width = `${Math.round(tr.width + 6)}px`;
      this.targetRing.style.height = `${Math.round(tr.height + 6)}px`;
      this.targetRing.style.borderColor = '#00f2fe';
      this.targetRing.style.boxShadow = '0 0 18px rgba(0,242,254,0.28)';
    }
    if (this.pinBadge) {
      this._pinActionBtn.textContent = '✕';
      this._pinActionBtn.style.display = 'inline';
      this._pinActionBtn.style.color = '#94a3b8';
      this._pinActionBtn.title = 'Unpin target field';
      this.pinBadge.style.display = 'inline-flex';
      const bw = this.pinBadge.offsetWidth || 120;
      const left = Math.max(8, Math.min(window.innerWidth - bw - 8, tr.right - bw));
      const top = Math.max(8, tr.top - 26);
      this.pinBadge.style.left = `${Math.round(left)}px`;
      this.pinBadge.style.top = `${Math.round(top)}px`;
    }
    if (activeSource && activeSource.isConnected) {
      this._paintCurve(activeSource.getBoundingClientRect(), tr, '#00f2fe');
    } else {
      if (this.tetherPath) this.tetherPath.setAttribute('d', '');
      if (this.tetherGlowPath) this.tetherGlowPath.setAttribute('d', '');
      if (this.startDot) this.startDot.setAttribute('opacity', '0');
      if (this.endDot) this.endDot.setAttribute('opacity', '0');
    }
  }
}

globalThis.TargetTether = TargetTether;
if (typeof module !== 'undefined' && module.exports) module.exports = TargetTether;