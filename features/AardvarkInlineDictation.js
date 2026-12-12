/**
 * AardvarkInlineDictation: In-place luxury Lattice dictation takeover for any focused
 * <textarea>, <input>, or [contenteditable] field on any webpage.
 */
class AardvarkInlineDictation {
  static _instance = null;
  static _lastEditable = null;
  static _trackerInstalled = false;

  static installFocusTracker() {
      if (this._trackerInstalled) return;
      this._trackerInstalled = true;
      const track = (e) => {
        const raw = (typeof SiteAdapters !== 'undefined' && typeof SiteAdapters.getEventTarget === 'function')
          ? SiteAdapters.getEventTarget(e)
          : (typeof e?.composedPath === 'function' ? (e.composedPath()[0] || e.target) : e?.target);
        const ed = this.findEditableTarget(raw);
        if (ed && !this.isOwnNode(ed)) {
          this._lastEditable = ed;
        }
      };
      document.addEventListener('focusin', track, true);
      document.addEventListener('pointerdown', track, true);
      document.addEventListener('contextmenu', track, true);
    }
  static isOwnNode(el) {
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest('.aardvark-inline-dictation-host') ||
      el.closest('.aardvark-field-picker-bar') ||
      el.closest('.ls-shell') ||
      el.closest('#ls-ov-toast')
    );
  }

  static findEditableTarget(el) {
    if (!el || el.nodeType !== 1) return null;
    if (this.isOwnNode(el)) return null;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA') return el.disabled || el.readOnly ? null : el;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      const ok = ['text', 'search', 'email', 'url', 'tel', ''].includes(t);
      return ok && !el.disabled && !el.readOnly ? el : null;
    }
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('contenteditable') === '') {
      let top = el;
      while (top.parentElement && (top.parentElement.isContentEditable || top.parentElement.getAttribute?.('contenteditable') === 'true')) {
        top = top.parentElement;
      }
      return this.isOwnNode(top) ? null : top;
    }
    const ce = el.closest?.('[contenteditable="true"], [contenteditable=""], [role="textbox"]');
    if (ce && !this.isOwnNode(ce)) return ce;
    return null;
  }

  static toggle(opts = {}) {
      this.installFocusTracker();
      const log = (ev, data = {}) => {
        try {
          window.__lunoDictationLog = window.__lunoDictationLog || [];
          window.__lunoDictationLog.push({ t: new Date().toISOString().slice(11, 23), ev, ...data });
          if (window.__lunoDictationLog.length > 40) window.__lunoDictationLog.shift();
        } catch (_) {}
      };

      const getDeepActive = () => (typeof SiteAdapters !== 'undefined' && typeof SiteAdapters.getDeepActiveElement === 'function')
        ? SiteAdapters.getDeepActiveElement(document)
        : document.activeElement;

      let pendingBadgeTarget = null;
      if (window.__aardvarkPendingTargetEl) {
        const cand = window.__aardvarkPendingTargetEl;
        const age = Date.now() - (window.__aardvarkPendingTargetAt || 0);
        window.__aardvarkPendingTargetEl = null;
        window.__aardvarkPendingTargetAt = 0;
        if (age < 5000 && cand.isConnected && this._isVisible(cand, false)) {
          pendingBadgeTarget = this.findEditableTarget(cand) || cand;
        }
      }

      const focused = this.findEditableTarget(getDeepActive());
      const focusedInView = (focused && this._isVisible(focused, true)) ? focused : null;
      const recent = (this._lastEditable && this._lastEditable.isConnected && this._isVisible(this._lastEditable, true))
        ? this._lastEditable
        : null;

      let adapterMatch = null;
      const siteAdapter = (typeof SiteAdapters !== 'undefined')
        ? SiteAdapters.resolve(location.hostname, location.pathname)
        : (typeof TargetTether !== 'undefined' ? TargetTether.getSiteAdapter(location.hostname, location.pathname) : null);

      if (!pendingBadgeTarget && !focusedInView && !recent && siteAdapter && Array.isArray(siteAdapter.preferredSelectors)) {
        const midY = window.innerHeight * 0.5;
        for (const sel of siteAdapter.preferredSelectors) {
          try {
            const all = (siteAdapter.shadowDom && typeof SiteAdapters !== 'undefined')
              ? SiteAdapters.querySelectorAllDeep(sel, document)
              : [...document.querySelectorAll(sel)];
            const inView = all.filter(el => this._isVisible(el, true) && !this.isOwnNode(el));
            if (inView.length) {
              inView.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return Math.abs((ra.top + ra.bottom) / 2 - midY) - Math.abs((rb.top + rb.bottom) / 2 - midY);
              });
              adapterMatch = this.findEditableTarget(inView[0]) || inView[0];
              break;
            }
          } catch (_) {}
        }
      }

      const target = opts.targetEl || pendingBadgeTarget || focusedInView || recent || focused || adapterMatch;
      const source = opts.targetEl ? 'opts' : (pendingBadgeTarget ? 'badge' : (focusedInView ? 'focusedInView' : (recent ? 'recent' : (focused ? 'focused' : (adapterMatch ? 'adapter' : 'none')))));

      if (this._instance) {
        const wasAlive = Boolean(!this._instance._destroyed && (this._instance.hostEl?.isConnected || this._instance._pickerCleanup));
        const sameField = this._instance.targetEl && target && this._instance.targetEl === target;
        const wasStandalone = !this._instance.targetEl && !target;
        try {
          this._instance.destroy({ syncFinal: true, focusTarget: Boolean(this._instance.targetEl) });
        } catch (_) {}
        this._instance = null;
        log('toggle-close', { wasAlive, sameField, wasStandalone, source });
        if (wasAlive && (sameField || wasStandalone)) return null;
      }

      const inst = new AardvarkInlineDictation(opts);
      this._instance = inst;
      try {
        if (target) {
          const r = target.getBoundingClientRect();
          log('toggle-attach', {
            source,
            adapter: siteAdapter?.id || 'generic',
            tag: target.tagName,
            cls: String(target.className || '').slice(0, 60),
            rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
            existingLen: (target.innerText || target.value || '').length
          });
          inst.attachToField(target);
        } else {
          log('toggle-picker', { source, adapter: siteAdapter?.id || 'generic' });
          inst.startFieldPicker();
        }
      } catch (err) {
        log('toggle-error', { error: err?.message || String(err) });
        if (this._instance === inst) this._instance = null;
        try { inst.destroy({ syncFinal: false }); } catch (_) {}
        throw err;
      }
      return inst;
    }
  static _isVisible(el, requireViewport = false) {
      if (!el || !el.isConnected) return false;
      const cs = window.getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 12 || r.height <= 12) return false;
      if (requireViewport) {
        return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      }
      return true;
    }
  constructor(opts = {}) {
    this.opts = opts || {};
    this.dictationUrl = opts.dictationUrl || '';
    this.targetEl = null;
    this.hostEl = null;
    this.stageEl = null;
    this.statusEl = null;
    this.micBtn = null;
    this.lattice = null;
    this.policy = null;
    this.surface = null;
    this.voiceEditor = null;
    this.adapter = null;
    this._lastSyncedText = null;
    this._resizeObs = null;
    this._syncRaf = 0;
    this._pickerCleanup = null;
    this._destroyed = false;
    this._injectStyles();
  }

  _injectStyles() {
        const css = `
          .aardvark-inline-dictation-host {
            position: fixed !important;
            z-index: 2147483640 !important;
            display: flex !important;
            flex-direction: column !important;
            background: rgba(11, 15, 25, 0.96) !important;
            border: 1.5px solid var(--aardvark-accent, rgba(0, 242, 254, 0.68)) !important;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.8), 0 0 28px rgba(0, 242, 254, 0.16) !important;
            backdrop-filter: blur(18px) !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
            font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, system-ui, sans-serif !important;
            animation: aardvarkTakeoverIn 220ms cubic-bezier(0.16, 1, 0.3, 1) both !important;
            transition: border-color 240ms ease, box-shadow 240ms ease !important;
          }
          .aardvark-inline-dictation-host.composer-docked,
          .aardvark-inline-dictation-host.aistudio-docked {
            background: rgba(19, 22, 30, 0.97) !important;
            border: 1.5px solid var(--aardvark-accent, rgba(56, 189, 248, 0.72)) !important;
            box-shadow: 0 -10px 36px rgba(0, 0, 0, 0.72), 0 0 26px rgba(56, 189, 248, 0.18) !important;
          }
          .aardvark-inline-dictation-host.listening {
            border-color: rgba(52, 211, 153, 0.88) !important;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78), 0 0 32px rgba(16, 185, 129, 0.28) !important;
          }
          .aardvark-inline-dictation-host.editing {
            border-color: rgba(245, 158, 11, 0.92) !important;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78), 0 0 32px rgba(245, 158, 11, 0.28) !important;
          }
          @keyframes aardvarkTakeoverIn {
            0% { opacity: 0; transform: translateY(6px) scale(0.985); }
            100% { opacity: 1; transform: translateY(0) scale(1); }
          }
          .aardvark-id-bar {
            display: flex !important;
            align-items: center !important;
            gap: 6px !important;
            padding: 6px 10px !important;
            background: rgba(9, 12, 20, 0.92) !important;
            border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
            flex-shrink: 0 !important;
            user-select: none !important;
            box-sizing: border-box !important;
            flex-wrap: wrap !important;
          }
          .aardvark-id-btn {
            display: inline-flex !important;
            align-items: center !important;
            justify-content: center !important;
            gap: 4px !important;
            padding: 3px 9px !important;
            border-radius: 999px !important;
            border: 1px solid rgba(255, 255, 255, 0.16) !important;
            background: rgba(255, 255, 255, 0.06) !important;
            color: #e2e8f0 !important;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
            font-size: 11px !important;
            font-weight: 700 !important;
            line-height: 1.3 !important;
            cursor: pointer !important;
            transition: background 140ms ease, border-color 140ms ease, color 140ms ease !important;
          }
          .aardvark-id-btn:hover {
            background: rgba(0, 242, 254, 0.16) !important;
            border-color: #00f2fe !important;
            color: #ffffff !important;
          }
          .aardvark-id-btn.mic-on {
            background: rgba(16, 185, 129, 0.18) !important;
            border-color: rgba(52, 211, 153, 0.7) !important;
            color: #6ee7b7 !important;
          }
          .aardvark-id-btn.primary {
            background: linear-gradient(135deg, #0284c7, #00f2fe) !important;
            border-color: transparent !important;
            color: #070a13 !important;
          }
          .aardvark-id-btn.run-ai {
            background: linear-gradient(135deg, #059669, #34d399) !important;
            border-color: transparent !important;
            color: #04130d !important;
          }
          .aardvark-id-status {
            flex: 1 !important;
            min-width: 60px !important;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
            font-size: 11px !important;
            color: #94a3b8 !important;
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
          }
          .aardvark-id-stage {
            flex: 1 !important;
            min-height: 0 !important;
            display: flex !important;
            flex-direction: column !important;
            overflow: hidden !important;
            position: relative !important;
          }
          .aardvark-id-resize-grip {
            position: absolute !important;
            right: 2px !important;
            bottom: 2px !important;
            width: 16px !important;
            height: 16px !important;
            cursor: nwse-resize !important;
            z-index: 25 !important;
            opacity: 0.52 !important;
            transition: opacity 140ms ease !important;
            background: linear-gradient(135deg, transparent 42%, var(--aardvark-accent, rgba(0, 242, 254, 0.7)) 42%, var(--aardvark-accent, rgba(0, 242, 254, 0.7)) 52%, transparent 52%, transparent 70%, var(--aardvark-accent, rgba(0, 242, 254, 0.7)) 70%, var(--aardvark-accent, rgba(0, 242, 254, 0.7)) 80%, transparent 80%) !important;
            border-bottom-right-radius: 6px !important;
          }
          .aardvark-id-resize-grip:hover {
            opacity: 1 !important;
          }
          .aardvark-field-picker-bar {
            position: fixed !important;
            top: 18px !important;
            left: 50% !important;
            transform: translateX(-50%) !important;
            z-index: 2147483647 !important;
            display: inline-flex !important;
            align-items: center !important;
            gap: 10px !important;
            padding: 8px 14px !important;
            border-radius: 999px !important;
            background: rgba(8, 12, 23, 0.95) !important;
            border: 1.5px solid #00f2fe !important;
            box-shadow: 0 14px 36px rgba(0, 0, 0, 0.8), 0 0 24px rgba(0, 242, 254, 0.24) !important;
            color: #f8fafc !important;
            font-family: system-ui, -apple-system, sans-serif !important;
            font-size: 13px !important;
            font-weight: 600 !important;
            backdrop-filter: blur(12px) !important;
          }
          .aardvark-field-picker-ring {
            position: fixed !important;
            pointer-events: none !important;
            z-index: 2147483646 !important;
            border: 2px solid #00f2fe !important;
            background: rgba(0, 242, 254, 0.10) !important;
            border-radius: 8px !important;
            box-shadow: 0 0 22px rgba(0, 242, 254, 0.42) !important;
            transition: all 100ms ease-out !important;
            display: none !important;
          }
        `;
        if (typeof applyCss === 'function') {
          applyCss(css, 'AardvarkInlineDictationStyles');
        } else {
          let s = document.getElementById('AardvarkInlineDictationStyles');
          if (!s) {
            s = document.createElement('style');
            s.id = 'AardvarkInlineDictationStyles';
            (document.head || document.documentElement).appendChild(s);
          }
          s.textContent = css;
        }
      }
  startFieldPicker() {
    const bar = document.createElement('div');
    bar.className = 'aardvark-field-picker-bar';
    bar.setAttribute('data-style-exclude', 'true');

    const lbl = document.createElement('span');
    lbl.textContent = '🎙️ Click any text field to take it over with Lattice Dictation';

    const scratchBtn = document.createElement('button');
    scratchBtn.type = 'button';
    scratchBtn.className = 'aardvark-id-btn primary';
    scratchBtn.textContent = '📝 Floating Pad';
    scratchBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      this.attachToField(null);
    };

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'aardvark-id-btn';
    cancelBtn.textContent = '✕ Esc';
    cancelBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      this.destroy({ syncFinal: false });
      if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
    };

    bar.append(lbl, scratchBtn, cancelBtn);
    const ring = document.createElement('div');
    ring.className = 'aardvark-field-picker-ring';
    ring.setAttribute('data-style-exclude', 'true');
    document.body.append(bar, ring);

    let hoveredField = null;
    const onMove = (e) => {
      const ed = AardvarkInlineDictation.findEditableTarget(e.target);
      hoveredField = ed;
      if (ed) {
        const r = ed.getBoundingClientRect();
        ring.style.display = 'block';
        ring.style.left = `${r.left - 3}px`;
        ring.style.top = `${r.top - 3}px`;
        ring.style.width = `${r.width + 6}px`;
        ring.style.height = `${r.height + 6}px`;
      } else {
        ring.style.display = 'none';
      }
    };

    const onClick = (e) => {
      if (bar.contains(e.target)) return;
      const ed = hoveredField || AardvarkInlineDictation.findEditableTarget(e.target);
      if (ed) {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        this.attachToField(ed);
      }
    };

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        this.destroy({ syncFinal: false });
        if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
      }
    };

    const cleanup = () => {
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      bar.remove();
      ring.remove();
      this._pickerCleanup = null;
    };

    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    this._pickerCleanup = cleanup;
  }

  attachToField(targetEl) {
        this.targetEl = targetEl || null;
        this._closing = false;
        this._userDragged = false;
        this._userResized = false;
        this._expandedHeight = false;
        this._lastTargetRect = (this.targetEl && this.targetEl.isConnected)
          ? (() => { const r = this.targetEl.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()
          : null;

        this.siteAdapter = (typeof SiteAdapters !== 'undefined')
          ? SiteAdapters.resolve(location.hostname, location.pathname)
          : (typeof TargetTether !== 'undefined' ? TargetTether.getSiteAdapter(location.hostname, location.pathname) : null);

        this.dockSpec = (this.targetEl && this.siteAdapter && typeof this.siteAdapter.getDockSpec === 'function')
          ? (this.siteAdapter.getDockSpec(this.targetEl) || { mode: 'overlay' })
          : { mode: 'overlay' };

        this._isComposerDocked = this.dockSpec.mode === 'composer-dock';
        this._isAiStudioPrompt = Boolean(this.siteAdapter?.id === 'aistudio' && this._isComposerDocked);

        this._savedTargetRange = null;
        this._isRichCaretMode = false;
        if (this.targetEl && this.targetEl.isContentEditable) {
          try {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
              const r0 = sel.getRangeAt(0);
              if (this.targetEl.contains(r0.commonAncestorContainer)) {
                this._savedTargetRange = r0.cloneRange();
              }
            }
          } catch (_) {}
          if (this.siteAdapter && typeof this.siteAdapter.shouldUseRichCaretMode === 'function') {
            this._isRichCaretMode = Boolean(this.siteAdapter.shouldUseRichCaretMode(this.targetEl));
          } else {
            const hasRichMedia = Boolean(this.targetEl.querySelector('img, figure, video, audio, blockquote, pre, a, hr'));
            const multiBlock = this.targetEl.querySelectorAll('.section, p').length > 1;
            const tallEditor = this.targetEl.getBoundingClientRect().height > 120;
            this._isRichCaretMode = hasRichMedia || multiBlock || tallEditor;
          }
        }

        const initialText = (this.targetEl && !this._isRichCaretMode) ? this._readFieldText(this.targetEl) : '';

        this.hostEl = document.createElement('div');
        const hostClasses = ['aardvark-inline-dictation-host'];
        if (this._isComposerDocked) hostClasses.push('composer-docked');
        if (this.dockSpec.className) hostClasses.push(this.dockSpec.className);
        this.hostEl.className = hostClasses.join(' ');
        const activeAccent = this.dockSpec.accent || this.siteAdapter?.accent || 'rgba(0, 242, 254, 0.72)';
        this.hostEl.style.setProperty('--aardvark-accent', activeAccent);
        this.hostEl.setAttribute('data-style-exclude', 'true');
        this.hostEl.setAttribute('data-aardvark-ignore', 'true');

        const tether = typeof TargetTether !== 'undefined' ? TargetTether.getInstance() : null;
        const snapBackToField = () => {
          this._userDragged = false;
          this._userResized = false;
          tether?.updateVisualTether?.({ isDragged: false });
          this._positionHost(true);
        };

        const mkBtn = (text, title, cls, fn) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'aardvark-id-btn' + (cls ? ' ' + cls : '');
          b.textContent = text;
          if (title) b.title = title;
          b.onmousedown = (e) => { e.preventDefault(); };
          b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); fn(e); };
          return b;
        };

        const clearAll = (saveReason = 'cleared') => {
          if (this.voiceEditor?.isEditing) this.voiceEditor.cancelEdit('Cleared');
          this.surface?.cancelCopyClearCountdown?.(false);
          const curTxt = this._getResolvedText();
          if (curTxt && saveReason) {
            this.surface?.pushDraftHistory?.(curTxt, saveReason);
          }
          if (this.surface?.isRawEditing) this.surface.exitRawEdit();
          if (this.surface) {
            this.surface.pasteBuffer = [];
            this.surface._syncPasteDock?.();
            this.surface.setSoftRange?.(null);
          }
          this.lattice?.reset?.();
          this.surface?.syncRestoreBar?.();
          if (!this._userDragged && !this._userResized && !this._expandedHeight) {
            this._positionHost(true);
          }
          if (!this._isRichCaretMode) this._syncToTarget(true);
          this.surface?.focus?.();
        };

        const submitViaAdapter = () => {
          const tgt = this.targetEl;
          const ad = this.siteAdapter;
          this.destroy({ syncFinal: true, focusTarget: Boolean(tgt) });
          if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
          setTimeout(() => {
            if (typeof SiteAdapters !== 'undefined') {
              SiteAdapters.submit(ad, tgt);
            } else if (tgt) {
              tgt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
            }
          }, 65);
        };

        this.micBtn = mkBtn('🎙️ Listen', 'Toggle microphone', '', () => this.toggleListening());
        const undoBtn = mkBtn('↩️', 'Undo [Ctrl+Z]', '', () => this.lattice?.undo?.());
        const redoBtn = mkBtn('↪️', 'Redo [Ctrl+Shift+Z]', '', () => this.lattice?.redo?.());
        const timelineBtn = mkBtn('⏱️', 'Timeline playback & WebVTT / SRT / JSON export', '', () => {
          if (typeof DictationTimelineDrawer !== 'undefined') {
            DictationTimelineDrawer.open(this.lattice, this.policy, { surface: this.surface });
          }
        });
        const prevBtn = mkBtn('🕘', 'Previous drafts cleared or copied in this tab', '', (e) => {
          this.surface?.openPreviousPopover?.(e.currentTarget);
        });
        const clearBtn = mkBtn('🧹', 'Clear text (recoverable via Bring Back / Previous)', '', () => clearAll('cleared'));
        const copyBtn = mkBtn('📋', 'Copy text & auto-clear after countdown (tap again to keep)', '', () => {
          if (this.surface && typeof this.surface.startCopyClearCountdown === 'function') {
            this.surface.startCopyClearCountdown(copyBtn, {
              delayMs: 3200,
              countingHtml: '✓ Keep',
              keptHtml: '✓ Kept',
              getText: () => this._getResolvedText(),
              onCopied: (txt) => {
                if (typeof AardvarkDictation !== 'undefined' && AardvarkDictation._fallbackCopy) {
                  try { navigator.clipboard.writeText(txt).catch(() => AardvarkDictation._fallbackCopy(txt)); } catch (_) {}
                }
              },
              onClear: () => clearAll(null)
            });
          } else {
            this._copyText(copyBtn);
          }
        });
        const expandBtn = mkBtn('↕️', 'Expand / compact downward (double-click bar to re-dock)', '', () => {
          this._expandedHeight = !this._expandedHeight;
          this._userResized = false;
          expandBtn.textContent = this._expandedHeight ? '⤡' : '↕️';
          this._positionHost(true);
        });

        const insertAtCaretBtn = this._isRichCaretMode
          ? mkBtn('📥 Insert', 'Insert dictated text at your saved cursor without overwriting photos or formatting', 'run-ai', () => {
              const txt = this._getResolvedText();
              if (!txt) return;
              const res = this._syncToTarget(true);
              if (res?.ok) {
                this.surface?.pushDraftHistory?.(txt, 'sent');
                this.lattice?.reset?.();
                tether?.updateVisualTether?.({ savedRange: this._savedTargetRange });
                this._setStatus('✓ Inserted at cursor! Keep dictating or click Done');
              } else {
                this._setStatus('⚠️ Could not insert at cursor — try copying');
              }
            })
          : null;

        const sendBtn = mkBtn('📤 Send', 'Send dictated text to pinned target field', 'primary', () => {
          if (!tether) return;
          const txt = this._getResolvedText();
          const res = tether.deliver(txt, { pastVerb: 'Sent' });
          if (res.ok) {
            this.surface?.pushDraftHistory?.(txt, 'sent');
            this._setStatus('✓ Sent to pinned target!');
          } else {
            this._setStatus('⚠️ ' + (res.error || 'No pinned target'));
          }
        });
        sendBtn.style.display = (!this.targetEl && tether?.targetEl?.isConnected) ? 'inline-flex' : 'none';

        const pinBtn = !this.targetEl && tether
          ? mkBtn('🎯 Pin', 'Drop a target pin on any field on this page', '', () => {
              tether.startPinDrop(() => {
                tether.setSourceElement(this.hostEl);
                sendBtn.style.display = 'inline-flex';
                this._setStatus('🎯 Target pinned · click Send when ready');
              });
            })
          : null;

        const submitActionBtn = this.dockSpec.showSubmitBtn
          ? mkBtn(
              this.dockSpec.submitLabel || '🚀 Send ⌘↵',
              this.dockSpec.submitTitle || 'Sync & Send [Cmd/Ctrl+Enter]',
              'run-ai',
              submitViaAdapter
            )
          : null;

        const doneBtn = mkBtn(this.targetEl ? '✓ Done' : '✕ Close', this.targetEl ? 'Commit to page field & close [Esc]' : 'Close floating pad [Esc]', 'primary', () => {
          tether?.setSourceElement?.(null);
          this.destroy({ syncFinal: true, focusTarget: Boolean(this.targetEl) });
          if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
        });

        this.statusEl = document.createElement('span');
        this.statusEl.className = 'aardvark-id-status';
        this.statusEl.textContent = this.dockSpec.statusText
          || (this._isRichCaretMode
              ? '📍 Rich Editor · Insert at cursor (photos safe)'
              : (this.targetEl ? `${this.siteAdapter?.name || 'Field'} · Synced` : 'Floating Pad · Ready'));

        const bar = document.createElement('div');
        bar.className = 'aardvark-id-bar';
        bar.title = 'Drag out of the way (stays tethered!) · Double-click to snap back';
        bar.append(this.micBtn, undoBtn, redoBtn, timelineBtn, prevBtn, copyBtn, clearBtn, expandBtn);
        if (pinBtn) bar.append(pinBtn, sendBtn);
        if (insertAtCaretBtn) bar.append(insertAtCaretBtn);
        bar.append(this.statusEl);
        if (submitActionBtn) bar.append(submitActionBtn);
        bar.append(doneBtn);

        bar.style.cursor = 'grab';
        this._attachStandaloneDrag(bar);

        this.stageEl = document.createElement('div');
        this.stageEl.className = 'aardvark-id-stage';

        const resizeGrip = document.createElement('div');
        resizeGrip.className = 'aardvark-id-resize-grip';
        resizeGrip.title = 'Drag corner to resize dictation area';
        let rDrag = null;
        const onResizeMove = (e) => {
          if (!rDrag || !this.hostEl) return;
          const pad = 10;
          const nw = Math.max(280, Math.min(window.innerWidth - rDrag.left - pad, Math.round(rDrag.w + (e.clientX - rDrag.sx))));
          const nh = Math.max(132, Math.min(window.innerHeight - rDrag.top - pad, Math.round(rDrag.h + (e.clientY - rDrag.sy))));
          this._userResized = true;
          this.hostEl.style.width = `${nw}px`;
          this.hostEl.style.height = `${nh}px`;
          this.surface?.overlaySvg?.scheduleSync?.();
          tether?.scheduleSync?.();
        };
        const onResizeUp = () => {
          if (!rDrag) return;
          rDrag = null;
          window.removeEventListener('pointermove', onResizeMove);
          window.removeEventListener('pointerup', onResizeUp);
        };
        resizeGrip.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          const r = this.hostEl.getBoundingClientRect();
          rDrag = { sx: e.clientX, sy: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
          window.addEventListener('pointermove', onResizeMove);
          window.addEventListener('pointerup', onResizeUp);
        });

        this.hostEl.append(bar, this.stageEl, resizeGrip);
        document.body.appendChild(this.hostEl);

        if (this.targetEl && tether?.attachVisualTether) {
          tether.attachVisualTether(this.targetEl, this.hostEl, {
            accent: activeAccent,
            savedRange: this._savedTargetRange,
            isRichCaret: this._isRichCaretMode,
            isDragged: false,
            label: this._isRichCaretMode ? '📍 Caret' : `🎯 ${this.siteAdapter?.name || 'Field'}`,
            onSnapBack: snapBackToField
          });
        } else if (!this.targetEl && tether?.targetEl?.isConnected) {
          tether.setSourceElement(this.hostEl);
        }

        this.lattice = new DictationLattice({ hotMs: 30000, warmMs: 180000 });
        this.policy = new DictationPolicy();
        this.policy.enabled = true;
        this.policy.literalEnabled = true;

        this._suppressVocabBroadcast = false;
        this._lastVocabSig = JSON.stringify(Array.from(this.policy.rules.entries()));
        this._onVocabMsg = (event) => {
          if (event.source !== window || !event.data || event.data.type !== 'AARDVARK_VOCAB_DATA') return;
          this._suppressVocabBroadcast = true;
          try {
            if (Array.isArray(event.data.rules)) {
              event.data.rules.forEach(([h, w]) => {
                if (h && w) this.policy.rules.set(h, w);
              });
            }
            if (Array.isArray(event.data.meta) && this.policy.ruleMeta) {
              event.data.meta.forEach(([h, m]) => {
                if (h && m && typeof m === 'object') {
                  this.policy.ruleMeta.set(h, m);
                  if (m.state === 'disabled' || m.state === 'suggested') this.policy.disabled.add(h);
                }
              });
            }
            this._lastVocabSig = JSON.stringify(Array.from(this.policy.rules.entries()));
            this.policy._emit?.();
          } finally {
            this._suppressVocabBroadcast = false;
          }
        };
        window.addEventListener('message', this._onVocabMsg);
        try { window.postMessage({ type: 'AARDVARK_VOCAB_LOAD' }, '*'); } catch (_) {}

        const syncPrevBtn = (list) => {
          const n = Array.isArray(list) ? list.length : 0;
          prevBtn.textContent = n > 0 ? `🕘 ${n}` : '🕘';
          prevBtn.style.opacity = n > 0 ? '1' : '0.48';
        };

        this.surface = new LatticeSurface(this.stageEl, this.lattice, this.policy, {
          compact: true,
          placeholder: this.dockSpec.placeholder
            || (this._isRichCaretMode ? 'Dictate new text to insert at cursor (photos & formatting stay intact)…' : 'Speak or type…'),
          storageScope: 'aardvark_ext_' + (location.hostname || 'page'),
          onHistoryChange: syncPrevBtn,
          onEditKey: (e) => (this.voiceEditor && this.voiceEditor.isEditing ? this.voiceEditor.handleEditKey(e) : false),
          onCancelEdit: () => this.voiceEditor?.cancelEdit?.(),
          onEscape: () => {
            if (this.voiceEditor?.isEditing) {
              this.voiceEditor.cancelEdit('Cancelled by Escape');
              return true;
            }
            if (this.surface?.softRange) {
              this.surface.setSoftRange(null);
              return true;
            }
            tether?.setSourceElement?.(null);
            this.destroy({ syncFinal: true, focusTarget: Boolean(this.targetEl) });
            if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
            return true;
          }
        });
        syncPrevBtn(this.surface.getDraftHistory());

        this.voiceEditor = new DictationVoiceEditor(this.lattice, this.policy, this.surface, {
          onStateChange: (st) => {
            if (!this.hostEl) return;
            const editing = Boolean(this.voiceEditor?.isEditing);
            this.hostEl.classList.toggle('editing', editing);
            if (editing) this._setStatus('✏️ Voice Edit — speak + "done" or type + Enter');
            else if (st?.mode === 'committed' || st?.mode === 'commit') {
              this._setStatus('✓ Edit applied');
              if (!this._isRichCaretMode) this._syncToTarget(true);
            } else if (st?.mode === 'delete' || st?.mode === 'undo' || st?.mode === 'redo') {
              if (!this._isRichCaretMode) this._syncToTarget(true);
            } else {
              this._setStatus(this.adapter?.isListening ? '🔴 Listening…' : '🔇 Paused');
            }
          }
        });

        this.adapter = new DictationEngineAdapter(this.lattice, {
          onStatus: (txt) => {
            if (!this.voiceEditor?.isEditing) this._setStatus(txt);
            if (/not-allowed|service-not-allowed|denied|blocked/i.test(String(txt || ''))) {
              this._offerFallbackWindow();
            }
          },
          onStateChange: (on) => {
            this.surface?.setListening?.(on);
            if (this.hostEl) this.hostEl.classList.toggle('listening', Boolean(on));
            if (this.micBtn) {
              this.micBtn.textContent = on ? '⏹️ Stop' : '🎙️ Listen';
              this.micBtn.classList.toggle('mic-on', Boolean(on));
            }
          },
          onTranscript: (ev) => {
            const handled = this.voiceEditor.handleTranscript(ev);
            if (ev.final && !this._isRichCaretMode) {
              requestAnimationFrame(() => this._syncToTarget(true));
            }
            return handled;
          }
        });

        if (initialText) {
          this.surface._suppressNextWordAnim = true;
          const paras = initialText.split(/\n\n+/);
          paras.forEach((p, idx) => {
            this.lattice.ingest(`seed:${Date.now()}:${idx}`, p.replace(/\n/g, ' '), { final: true });
          });
          this._lastSyncedText = initialText;
        }

        const scheduleAutoGrowDown = () => {
          if (this._destroyed || this._userResized || this._expandedHeight || this._isComposerDocked || !this.hostEl?.isConnected) return;
          requestAnimationFrame(() => {
            if (this._destroyed || !this.hostEl?.isConnected || !this.stageEl) return;
            const scroller = this.stageEl.querySelector('.ls-doc, .ls-scroll, .ls-root') || this.stageEl.firstElementChild;
            if (!scroller) return;
            const overflow = scroller.scrollHeight - scroller.clientHeight;
            if (overflow <= 8) return;
            const hr = this.hostEl.getBoundingClientRect();
            const pad = 10;
            const maxDownH = Math.max(hr.height, Math.min(Math.round(window.innerHeight * 0.58), Math.round(window.innerHeight - hr.top - pad)));
            const nextH = Math.min(maxDownH, Math.ceil(hr.height + overflow + 18));
            if (nextH > hr.height + 4) {
              this.hostEl.style.height = `${nextH}px`;
              this.surface?.overlaySvg?.scheduleSync?.();
              tether?.scheduleSync?.();
            }
          });
        };

        this._unsubLattice = this.lattice.on((ev) => {
          if (ev && ev.type === 'undoState') return;
          scheduleAutoGrowDown();
          if (!this._isRichCaretMode) {
            this._scheduleFieldSync(Boolean(ev && /^(splice|edit|move|insert|select|undo|redo|joint|restore)$/.test(ev.type)));
          }
        });
        this._unsubPolicy = this.policy.on(() => {
          if (!this._isRichCaretMode) this._scheduleFieldSync(true);
          if (!this._suppressVocabBroadcast) {
            const sig = JSON.stringify(Array.from(this.policy.rules.entries()));
            if (sig !== this._lastVocabSig) {
              this._lastVocabSig = sig;
              try {
                window.postMessage({
                  type: 'AARDVARK_VOCAB_SAVE',
                  rules: Array.from(this.policy.rules.entries()),
                  meta: this.policy.ruleMeta ? Array.from(this.policy.ruleMeta.entries()) : []
                }, '*');
              } catch (_) {}
            }
          }
        });

        this.surface.root.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (this.dockSpec.submitOnModEnter) {
              submitViaAdapter();
              return;
            }
            const tgt = this.targetEl;
            tether?.setSourceElement?.(null);
            this.destroy({ syncFinal: true, focusTarget: Boolean(tgt) });
            if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
            if (tgt && tgt.tagName === 'INPUT') {
              setTimeout(() => {
                tgt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
              }, 25);
            }
          }
        });

        this._positionHost();
        this._attachGeometryObservers();
        this.surface.root.focus({ preventScroll: true });
        this.adapter.start();
      }
  _offerFallbackWindow() {
    const ov = this.surface?.overlaySvg;
    if (ov && typeof ov._showToast === 'function' && this.dictationUrl) {
      ov._showToast('🔒 This site blocks page mic access — open extension mic window?', {
        accent: '#f59e0b',
        durationMs: 9000,
        actions: [{
          label: '🪟 Open Fallback',
          onClick: () => {
            this.destroy({ syncFinal: true });
            if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
            if (typeof AardvarkDictation !== 'undefined' && typeof AardvarkDictation.openIframeFallback === 'function') {
              AardvarkDictation.openIframeFallback(this.dictationUrl);
            }
          }
        }]
      });
    }
  }

  _attachStandaloneDrag(bar) {
        let drag = null;
        const getTether = () => (typeof TargetTether !== 'undefined' ? TargetTether.getInstance() : null);
        const onMove = (e) => {
          if (!drag || !this.hostEl) return;
          const dx = e.clientX - drag.sx;
          const dy = e.clientY - drag.sy;
          if (!drag.moved && Math.hypot(dx, dy) < 4) return;
          drag.moved = true;
          this._userDragged = true;
          const nx = Math.max(8, Math.min(window.innerWidth - drag.w - 8, drag.left + dx));
          const ny = Math.max(8, Math.min(window.innerHeight - drag.h - 8, drag.top + dy));
          this.hostEl.style.left = `${nx}px`;
          this.hostEl.style.top = `${ny}px`;
          if (this.surface?.overlaySvg) this.surface.overlaySvg.scheduleSync();
          const tether = getTether();
          if (tether) {
            tether.updateVisualTether?.({ isDragged: true });
            tether.scheduleSync?.();
          }
        };
        const onUp = () => {
          if (!drag) return;
          drag = null;
          bar.style.cursor = 'grab';
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        bar.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || e.target.closest('button')) return;
          const r = this.hostEl.getBoundingClientRect();
          drag = { sx: e.clientX, sy: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height, moved: false };
          bar.style.cursor = 'grabbing';
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
        bar.addEventListener('dblclick', (e) => {
          if (e.target.closest('button')) return;
          this._userDragged = false;
          this._userResized = false;
          getTether()?.updateVisualTether?.({ isDragged: false });
          this._positionHost(true);
        });
      }

  _positionHost(forceHeight = false) {
        if (!this.hostEl) return;
        const pad = 10;
        const syncOverlays = () => {
          if (this.surface?.overlaySvg) this.surface.overlaySvg.scheduleSync();
          if (typeof TargetTether !== 'undefined') TargetTether.getInstance().scheduleSync();
        };

        if (this._userDragged) {
          const r = this.hostEl.getBoundingClientRect();
          let h = r.height;
          if (forceHeight) {
            h = this._expandedHeight
              ? Math.max(320, Math.round(window.innerHeight * 0.60))
              : Math.max(176, Math.min(240, Math.round(window.innerHeight * 0.32)));
            this.hostEl.style.height = `${h}px`;
          }
          const left = Math.max(pad, Math.min(window.innerWidth - r.width - pad, Math.round(r.left)));
          const top = Math.max(pad, Math.min(window.innerHeight - h - pad, Math.round(r.top)));
          this.hostEl.style.left = `${left}px`;
          this.hostEl.style.top = `${top}px`;
          syncOverlays();
          return;
        }

        if (!this.targetEl || !this.targetEl.isConnected) {
          const w = Math.min(560, window.innerWidth - 28);
          const h = this._expandedHeight
            ? Math.max(320, Math.round(window.innerHeight * 0.58))
            : Math.min(280, Math.round(window.innerHeight * 0.36));
          this.hostEl.style.left = `${Math.round((window.innerWidth - w) / 2)}px`;
          this.hostEl.style.top = `${Math.round(window.innerHeight - h - 36)}px`;
          this.hostEl.style.width = `${w}px`;
          this.hostEl.style.height = `${h}px`;
          this.hostEl.style.borderRadius = '14px';
          syncOverlays();
          return;
        }

        if (this._isComposerDocked) {
          const container = (this.dockSpec?.containerEl && this.dockSpec.containerEl.isConnected)
            ? this.dockSpec.containerEl
            : this.targetEl;
          const cr = container.getBoundingClientRect();
          const tr = this.targetEl.getBoundingClientRect();
          const baseW = cr.width > 120 ? cr.width : tr.width;
          const w = Math.max(340, Math.min(window.innerWidth - pad * 2, Math.round(baseW)));
          const h = this._expandedHeight
            ? Math.max(320, Math.round(window.innerHeight * 0.58))
            : Math.max(180, Math.min(Math.round(window.innerHeight * 0.46), Math.round(Math.max(188, tr.height + 136))));
          const baseLeft = cr.width > 120 ? cr.left : tr.left;
          const left = Math.max(pad, Math.min(window.innerWidth - w - pad, Math.round(baseLeft)));
          const spaceBelowComposer = window.innerHeight - tr.top - pad;
          let topTarget;
          if (spaceBelowComposer >= h) {
            topTarget = Math.max(pad, Math.round(tr.top));
          } else if (cr.top >= h + pad + 8) {
            topTarget = Math.round(cr.top - h - 8);
          } else {
            topTarget = Math.max(pad, Math.round(Math.max(tr.bottom + 4, cr.top + Math.min(cr.height * 0.56, tr.bottom - cr.top + 4)) - h));
          }

          this.hostEl.style.left = `${left}px`;
          this.hostEl.style.top = `${topTarget}px`;
          this.hostEl.style.width = `${w}px`;
          this.hostEl.style.height = `${h}px`;
          this.hostEl.style.borderRadius = '16px';
          syncOverlays();
          return;
        }

        const r = this.targetEl.getBoundingClientRect();
        const cs = window.getComputedStyle(this.targetEl);
        const radius = Math.max(8, Math.min(18, parseFloat(cs.borderRadius) || 10));

        const minW = Math.min(360, window.innerWidth - pad * 2);
        const w = Math.max(minW, Math.min(window.innerWidth - pad * 2, Math.round(r.width)));
        const minH = 176;
        const maxH = Math.max(240, Math.round(window.innerHeight * 0.52));
        const h = this._expandedHeight
          ? Math.max(320, Math.round(window.innerHeight * 0.60))
          : Math.max(minH, Math.min(maxH, Math.round(Math.max(r.height + 56, minH))));

        const left = Math.max(pad, Math.min(window.innerWidth - w - pad, Math.round(r.left)));
        let top;
        if (this.dockSpec?.mode === 'force-above' && r.top >= h + pad + 8) {
          top = Math.round(r.top - h - 8);
        } else {
          const desiredTop = Math.max(pad, Math.round(r.top));
          const maxTop = Math.max(pad, window.innerHeight - h - pad);
          top = Math.min(desiredTop, maxTop);
        }

        this.hostEl.style.left = `${left}px`;
        this.hostEl.style.top = `${top}px`;
        this.hostEl.style.width = `${w}px`;
        this.hostEl.style.height = `${h}px`;
        this.hostEl.style.borderRadius = `${radius}px`;
        syncOverlays();
      }

  _attachGeometryObservers() {
        this._onWindowResize = () => this._positionHost();
        this._onReposition = (e) => {
          if (e?.target && this.hostEl && (e.target === this.hostEl || this.hostEl.contains(e.target))) return;
          if (typeof TargetTether !== 'undefined') TargetTether.getInstance().scheduleSync();
          if (this._userDragged || this._userResized) return;
          if (this._suppressTargetResizeUntil && Date.now() < this._suppressTargetResizeUntil) return;
          if (this.adapter?.isListening) return;
          this._positionHost();
        };
        window.addEventListener('resize', this._onWindowResize);
        window.addEventListener('scroll', this._onReposition, true);
        if (this.targetEl && typeof ResizeObserver !== 'undefined') {
          this._resizeObs = new ResizeObserver(() => this._onReposition());
          this._resizeObs.observe(this.targetEl);
        }
      }
  _setStatus(txt) {
    if (this.statusEl) this.statusEl.textContent = String(txt || '');
  }

  toggleListening() {
    if (!this.adapter) return;
    if (this.adapter.isListening) this.adapter.stop();
    else this.adapter.start();
  }

  _getResolvedText() {
    if (!this.surface) return '';
    return String(this.surface.getText() || '').trim();
  }

  _readFieldText(el) {
    if (!el) return '';
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') return String(el.value || '');
    return String(el.innerText || el.textContent || '');
  }

  _scheduleFieldSync(isCommit = false) {
    if (!this.targetEl || this._destroyed) return;
    if (this._syncRaf) cancelAnimationFrame(this._syncRaf);
    this._syncRaf = requestAnimationFrame(() => {
      this._syncRaf = 0;
      this._syncToTarget(isCommit);
    });
  }

  _syncToTarget(finalCommit = false, opts = {}) {
      let el = this.targetEl;
      if (el && el.isConnected) {
        try {
          const r = el.getBoundingClientRect();
          if (r.width > 12 && r.height > 12) {
            this._lastTargetRect = { left: r.left, top: r.top, width: r.width, height: r.height };
          }
        } catch (_) {}
      } else if (this._lastTargetRect) {
        const sel = 'div.doc[contenteditable="true"], [contenteditable="true"], textarea, [role="textbox"]';
        const rawCandidates = (this.siteAdapter?.shadowDom && typeof SiteAdapters !== 'undefined')
          ? SiteAdapters.querySelectorAllDeep(sel, document)
          : [...document.querySelectorAll(sel)];
        const candidates = rawCandidates.filter(c => AardvarkInlineDictation._isVisible(c, true) && !AardvarkInlineDictation.isOwnNode(c));
        let best = null;
        let bestDist = 140;
        for (const c of candidates) {
          const r = c.getBoundingClientRect();
          const dist = Math.hypot(r.left - this._lastTargetRect.left, r.top - this._lastTargetRect.top);
          if (dist < bestDist) {
            bestDist = dist;
            best = c;
          }
        }
        if (best) {
          this.targetEl = el = best;
        }
      }

      if (!el || !el.isConnected) return { ok: false, verified: false, error: 'Target field detached' };
      const text = this._getResolvedText();
      if (!text && this._isRichCaretMode) return { ok: true, verified: true, method: 'empty-caret-noop' };
      if (text === this._lastSyncedText && !finalCommit) return { ok: true, verified: true, method: 'unchanged' };

      this._suppressTargetResizeUntil = Date.now() + 450;

      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && typeof desc.set === 'function') desc.set.call(el, text);
        else el.value = text;
        try {
          el.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            composed: true,
            inputType: text ? 'insertText' : 'deleteContentBackward',
            data: text || null
          }));
        } catch (_) {
          el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        }
        if (finalCommit) el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        this._lastSyncedText = text;
        return { ok: true, verified: true, method: 'value-setter', length: text.length };
      }

      if (!finalCommit) return { ok: true, verified: true, method: 'deferred' };
      if (this.siteAdapter?.deferSyncUntilCommit && !this._closing && !opts.forceSync) {
        return { ok: true, verified: true, method: 'deferred-until-commit' };
      }
      if (this.surface?.isRawEditing && !this._closing) {
        return { ok: true, verified: true, method: 'deferred-raw-edit' };
      }

      const norm = (s) => String(s || '').replace(/[\u200B\r\n\s]+/g, ' ').trim();
      const curNorm = norm(this._readFieldText(el));
      const wantNorm = norm(text);
      if (!this._isRichCaretMode && wantNorm && curNorm === wantNorm && !el.classList?.contains('empty')) {
        this._lastSyncedText = text;
        if (opts.keepTargetFocus) {
          try { el.focus({ preventScroll: true }); } catch (_) {}
        }
        return { ok: true, verified: true, method: 'already-synced', length: text.length };
      }

      const prevFocus = (typeof SiteAdapters !== 'undefined') ? SiteAdapters.getDeepActiveElement(document) : document.activeElement;
      const shouldRestoreFocus = !this._destroyed && !this._closing && !opts.keepTargetFocus;
      let res = { ok: false, verified: false, error: 'TargetTether unavailable' };
      try {
        if (typeof TargetTether !== 'undefined' && typeof TargetTether.writeToElement === 'function') {
          if (this._isRichCaretMode) {
            res = TargetTether.writeToElement(el, text, { mode: 'caret', savedRange: this._savedTargetRange });
            try {
              const sel = window.getSelection();
              if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                this._savedTargetRange = sel.getRangeAt(0).cloneRange();
              } else {
                this._savedTargetRange = null;
              }
            } catch (_) {
              this._savedTargetRange = null;
            }
          } else {
            res = TargetTether.writeToElement(el, text, { mode: 'replace' });
          }
          if (res?.ok) this._lastSyncedText = text;
        }
      } finally {
        if (shouldRestoreFocus && prevFocus && prevFocus !== el && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
          prevFocus.focus({ preventScroll: true });
        }
      }
      return res;
    }
  async _copyText(btn) {
    const text = this._getResolvedText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      if (typeof AardvarkDictation !== 'undefined' && AardvarkDictation._fallbackCopy) {
        AardvarkDictation._fallbackCopy(text);
      }
    }
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = '✓';
      setTimeout(() => { btn.textContent = orig; }, 1000);
    }
  }

  destroy(opts = {}) {
        if (this._destroyed) return;
        this._closing = true;

        const log = (ev, data = {}) => {
          try {
            window.__lunoDictationLog = window.__lunoDictationLog || [];
            window.__lunoDictationLog.push({ t: new Date().toISOString().slice(11, 23), ev, ...data });
            if (window.__lunoDictationLog.length > 40) window.__lunoDictationLog.shift();
          } catch (_) {}
        };

        let finalText = '';
        let syncRes = null;
        const hadTarget = Boolean(this.targetEl);
        const targetWasRichCaret = Boolean(this._isRichCaretMode);

        if (opts.syncFinal && hadTarget) {
          try {
            if (this.voiceEditor?.isEditing && this.voiceEditor.editSession) {
              const ses = this.voiceEditor.editSession;
              const pending = typeof ses.typedBuffer === 'string'
                ? ses.typedBuffer.trim()
                : [...(ses.committedParts || []), ses.lastInterimBody].filter(Boolean).join(' ').trim();
              if (pending) this.voiceEditor.commitEdit(pending);
              else this.voiceEditor.cancelEdit('Closed');
            }
          } catch (_) {}
          try { if (this.surface?.isRawEditing) this.surface.exitRawEdit(); } catch (_) {}
          try { this.lattice?.finalizeAll?.(); } catch (_) {}

          finalText = this._getResolvedText();
          if (finalText) {
            try { this.surface?.pushDraftHistory?.(finalText, 'sent'); } catch (_) {}
          }
          syncRes = this._syncToTarget(true, { keepTargetFocus: Boolean(opts.focusTarget) });
          log('destroy-sync', {
            hadTarget,
            richCaret: targetWasRichCaret,
            textLen: finalText.length,
            textSample: finalText.slice(0, 60),
            targetConnected: Boolean(this.targetEl?.isConnected),
            targetCls: String(this.targetEl?.className || '').slice(0, 50),
            syncRes,
            domAfterSync: this.targetEl ? String(this.targetEl.innerText || this.targetEl.value || '').slice(0, 80) : null
          });
        }

        const tgt = this.targetEl;
        const hostRef = this.hostEl;
        this._destroyed = true;

        if (typeof TargetTether !== 'undefined') {
          try { TargetTether.getInstance().detachVisualTether(hostRef); } catch (_) {}
        }
        if (this._onVocabMsg) {
          window.removeEventListener('message', this._onVocabMsg);
          this._onVocabMsg = null;
        }
        if (typeof DictationTimelineDrawer !== 'undefined' && DictationTimelineDrawer._instance?.lattice === this.lattice) {
          DictationTimelineDrawer._instance.close();
        }
        if (this._pickerCleanup) this._pickerCleanup();
        if (this._syncRaf) cancelAnimationFrame(this._syncRaf);
        if (this._resizeObs) this._resizeObs.disconnect();
        if (this._onWindowResize) {
          window.removeEventListener('resize', this._onWindowResize);
          this._onWindowResize = null;
        }
        if (this._onReposition) {
          window.removeEventListener('scroll', this._onReposition, true);
          this._onReposition = null;
        }
        if (this._unsubLattice) this._unsubLattice();
        if (this._unsubPolicy) this._unsubPolicy();
        try { this.adapter?.destroy?.(); } catch (e) {}
        try { this.surface?.destroy?.(); } catch (e) {}
        if (this.hostEl) this.hostEl.remove();

        if (opts.focusTarget && tgt && tgt.isConnected) {
          try { tgt.focus({ preventScroll: true }); } catch (e) {}
        }

        const rescueToClipboard = (reason) => {
          if (!finalText) return;
          try { navigator.clipboard?.writeText?.(finalText).catch(() => {}); } catch (_) {}
          const toast = document.createElement('div');
          toast.setAttribute('data-style-exclude', 'true');
          toast.setAttribute('data-aardvark-ignore', 'true');
          toast.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:9px 15px;border-radius:10px;background:rgba(15,23,42,0.96);border:1.5px solid #f59e0b;color:#fef3c7;font-family:system-ui,-apple-system,sans-serif;font-size:12.5px;font-weight:600;box-shadow:0 12px 32px rgba(0,0,0,0.75);pointer-events:auto;';
          toast.textContent = `⚠️ ${reason} — copied your text to clipboard (Cmd/Ctrl+V to paste)`;
          document.body.appendChild(toast);
          setTimeout(() => toast.remove(), 5500);
        };

        if (opts.syncFinal && hadTarget && finalText) {
          if (!syncRes?.ok) {
            rescueToClipboard('Target comment box did not accept text');
          } else if (tgt && tgt.isContentEditable && !targetWasRichCaret) {
            const wantHead = finalText.replace(/[\u200B\r\n\s]+/g, ' ').trim().slice(0, 20);
            setTimeout(() => {
              if (!tgt.isConnected) {
                log('post-check-detached', { textLen: finalText.length });
                rescueToClipboard('Comment box closed after Done');
                return;
              }
              const cur = String(tgt.innerText || tgt.textContent || '').replace(/[\u200B\r\n\s]+/g, ' ').trim();
              if (wantHead && !cur.includes(wantHead)) {
                const retry = typeof TargetTether !== 'undefined'
                  ? TargetTether.writeToElement(tgt, finalText, { mode: 'replace' })
                  : { ok: false };
                log('post-check-cleared-retry', { curBeforeRetry: cur.slice(0, 60), retry });
                if (!retry?.ok) {
                  rescueToClipboard('Site cleared the comment box after Done');
                }
              } else {
                log('post-check-ok', { curSample: cur.slice(0, 60) });
              }
            }, 220);
          }
        }
      }
}

AardvarkInlineDictation.installFocusTracker();
globalThis.AardvarkInlineDictation = AardvarkInlineDictation;
if (typeof module !== 'undefined' && module.exports) module.exports = AardvarkInlineDictation;