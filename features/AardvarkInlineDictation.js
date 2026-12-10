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
    const track = (el) => {
      const ed = this.findEditableTarget(el);
      if (ed && !this.isOwnNode(ed)) {
        this._lastEditable = ed;
      }
    };
    document.addEventListener('focusin', (e) => track(e.target), true);
    document.addEventListener('pointerdown', (e) => track(e.target), true);
    document.addEventListener('contextmenu', (e) => track(e.target), true);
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
    const focused = this.findEditableTarget(document.activeElement);
    const recent = (this._lastEditable && this._lastEditable.isConnected && this._isVisible(this._lastEditable))
      ? this._lastEditable
      : null;
    const target = focused || recent;

    if (this._instance) {
      const sameField = this._instance.targetEl && target && this._instance.targetEl === target;
      const wasStandalone = !this._instance.targetEl && !target;
      this._instance.destroy({ syncFinal: true, focusTarget: Boolean(this._instance.targetEl) });
      this._instance = null;
      if (sameField || wasStandalone) return null;
    }

    const inst = new AardvarkInlineDictation(opts);
    this._instance = inst;
    if (target) {
      inst.attachToField(target);
    } else {
      inst.startFieldPicker();
    }
    return inst;
  }

  static _isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 12 && r.height > 12;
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
        background: rgba(8, 12, 22, 0.96) !important;
        border: 1.5px solid rgba(0, 242, 254, 0.65) !important;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78), 0 0 28px rgba(0, 242, 254, 0.16) !important;
        backdrop-filter: blur(16px) !important;
        overflow: hidden !important;
        box-sizing: border-box !important;
        font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, system-ui, sans-serif !important;
        animation: aardvarkTakeoverIn 220ms cubic-bezier(0.16, 1, 0.3, 1) both !important;
        transition: border-color 240ms ease, box-shadow 240ms ease !important;
      }
      .aardvark-inline-dictation-host.listening {
        border-color: rgba(52, 211, 153, 0.85) !important;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78), 0 0 30px rgba(16, 185, 129, 0.24) !important;
      }
      .aardvark-inline-dictation-host.editing {
        border-color: rgba(245, 158, 11, 0.9) !important;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78), 0 0 32px rgba(245, 158, 11, 0.26) !important;
      }
      @keyframes aardvarkTakeoverIn {
        0% { opacity: 0; transform: scale(0.985); }
        100% { opacity: 1; transform: scale(1); }
      }
      .aardvark-id-bar {
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
        padding: 5px 9px !important;
        background: rgba(6, 9, 17, 0.92) !important;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
        flex-shrink: 0 !important;
        user-select: none !important;
        box-sizing: border-box !important;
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
      .aardvark-id-status {
        flex: 1 !important;
        min-width: 40px !important;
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
        const initialText = this.targetEl ? this._readFieldText(this.targetEl) : '';

        this.hostEl = document.createElement('div');
        this.hostEl.className = 'aardvark-inline-dictation-host';
        this.hostEl.setAttribute('data-style-exclude', 'true');
        this.hostEl.setAttribute('data-aardvark-ignore', 'true');

        const mkBtn = (text, title, cls, fn) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'aardvark-id-btn' + (cls ? ' ' + cls : '');
          b.textContent = text;
          if (title) b.title = title;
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
          this._syncToTarget(true);
          this.surface?.focus?.();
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

        const tether = typeof TargetTether !== 'undefined' ? TargetTether.getInstance() : null;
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

        const doneBtn = mkBtn(this.targetEl ? '✓ Done' : '✕ Close', this.targetEl ? 'Commit to page field & close [Esc]' : 'Close floating pad [Esc]', 'primary', () => {
          tether?.setSourceElement?.(null);
          this.destroy({ syncFinal: true, focusTarget: Boolean(this.targetEl) });
          if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
        });

        this.statusEl = document.createElement('span');
        this.statusEl.className = 'aardvark-id-status';
        this.statusEl.textContent = this.targetEl ? 'Synced to field · Ready' : 'Floating Pad · Ready';

        const bar = document.createElement('div');
        bar.className = 'aardvark-id-bar';
        bar.append(this.micBtn, undoBtn, redoBtn, timelineBtn, prevBtn, copyBtn, clearBtn);
        if (pinBtn) bar.append(pinBtn, sendBtn);
        bar.append(this.statusEl, doneBtn);

        if (!this.targetEl) {
          bar.style.cursor = 'grab';
          this._attachStandaloneDrag(bar);
          if (tether?.targetEl?.isConnected) tether.setSourceElement(this.hostEl);
        }

        this.stageEl = document.createElement('div');
        this.stageEl.className = 'aardvark-id-stage';

        this.hostEl.append(bar, this.stageEl);
        document.body.appendChild(this.hostEl);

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
          placeholder: 'Speak or type…',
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
              this._syncToTarget(true);
            } else if (st?.mode === 'delete' || st?.mode === 'undo' || st?.mode === 'redo') {
              this._syncToTarget(true);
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
            if (ev.final) {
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

        this._unsubLattice = this.lattice.on((ev) => {
          if (ev && ev.type === 'undoState') return;
          this._scheduleFieldSync(Boolean(ev && /^(splice|edit|move|insert|select|undo|redo|joint|restore)$/.test(ev.type)));
        });
        this._unsubPolicy = this.policy.on(() => {
          this._scheduleFieldSync(true);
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
            const tgt = this.targetEl;
            tether?.setSourceElement?.(null);
            this.destroy({ syncFinal: true, focusTarget: Boolean(tgt) });
            if (AardvarkInlineDictation._instance === this) AardvarkInlineDictation._instance = null;
            if (tgt) {
              setTimeout(() => {
                tgt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
              }, 20);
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
    const onMove = (e) => {
      if (!drag || !this.hostEl) return;
      const nx = Math.max(8, Math.min(window.innerWidth - drag.w - 8, drag.left + (e.clientX - drag.sx)));
      const ny = Math.max(8, Math.min(window.innerHeight - drag.h - 8, drag.top + (e.clientY - drag.sy)));
      this.hostEl.style.left = `${nx}px`;
      this.hostEl.style.top = `${ny}px`;
      if (this.surface?.overlaySvg) this.surface.overlaySvg.scheduleSync();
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
      drag = { sx: e.clientX, sy: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
      bar.style.cursor = 'grabbing';
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  _positionHost() {
    if (!this.hostEl) return;
    const pad = 10;
    if (!this.targetEl || !this.targetEl.isConnected) {
      const w = Math.min(540, window.innerWidth - 28);
      const h = Math.min(280, Math.round(window.innerHeight * 0.36));
      this.hostEl.style.left = `${Math.round((window.innerWidth - w) / 2)}px`;
      this.hostEl.style.top = `${Math.round(window.innerHeight - h - 36)}px`;
      this.hostEl.style.width = `${w}px`;
      this.hostEl.style.height = `${h}px`;
      this.hostEl.style.borderRadius = '14px';
      if (this.surface?.overlaySvg) this.surface.overlaySvg.scheduleSync();
      return;
    }

    const r = this.targetEl.getBoundingClientRect();
    const cs = window.getComputedStyle(this.targetEl);
    const radius = Math.max(8, Math.min(18, parseFloat(cs.borderRadius) || 10));

    const minW = Math.min(340, window.innerWidth - pad * 2);
    const w = Math.max(minW, Math.min(window.innerWidth - pad * 2, Math.round(r.width)));
    const minH = 132;
    const maxH = Math.max(200, Math.round(window.innerHeight * 0.48));
    const h = Math.max(minH, Math.min(maxH, Math.round(Math.max(r.height + 34, minH))));

    let left = Math.max(pad, Math.min(window.innerWidth - w - pad, Math.round(r.left)));
    let top;
    const isNearBottom = r.bottom > window.innerHeight * 0.62;
    if (isNearBottom) {
      top = Math.max(pad, Math.round(r.bottom - h));
    } else {
      top = Math.max(pad, Math.min(window.innerHeight - h - pad, Math.round(r.top)));
    }

    this.hostEl.style.left = `${left}px`;
    this.hostEl.style.top = `${top}px`;
    this.hostEl.style.width = `${w}px`;
    this.hostEl.style.height = `${h}px`;
    this.hostEl.style.borderRadius = `${radius}px`;
    if (this.surface?.overlaySvg) this.surface.overlaySvg.scheduleSync();
  }

  _attachGeometryObservers() {
    this._onReposition = () => this._positionHost();
    window.addEventListener('resize', this._onReposition);
    window.addEventListener('scroll', this._onReposition, true);
    if (this.targetEl && typeof ResizeObserver !== 'undefined') {
      this._resizeObs = new ResizeObserver(() => this._positionHost());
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

  _syncToTarget(finalCommit = false) {
    const el = this.targetEl;
    if (!el || !el.isConnected) return;
    const text = this._getResolvedText();
    if (text === this._lastSyncedText && !finalCommit) return;

    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') desc.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (finalCommit) el.dispatchEvent(new Event('change', { bubbles: true }));
      this._lastSyncedText = text;
      return;
    }

    if (!finalCommit) return;

    const prevFocus = document.activeElement;
    try {
      el.focus({ preventScroll: true });
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const ok = document.execCommand('insertText', false, text);
      if (!ok || (el.innerText || '').trim() !== text.trim()) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
      this._lastSyncedText = text;
    } catch (e) {
      try {
        el.textContent = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        this._lastSyncedText = text;
      } catch (_) {}
    } finally {
      if (!this._destroyed && prevFocus && prevFocus !== el && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        prevFocus.focus({ preventScroll: true });
      }
    }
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
      if (opts.syncFinal) this._syncToTarget(true);
      this._destroyed = true;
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
      if (this._onReposition) {
        window.removeEventListener('resize', this._onReposition);
        window.removeEventListener('scroll', this._onReposition, true);
      }
      if (this._unsubLattice) this._unsubLattice();
      if (this._unsubPolicy) this._unsubPolicy();
      try { this.adapter?.destroy?.(); } catch (e) {}
      try { this.surface?.destroy?.(); } catch (e) {}
      if (this.hostEl) this.hostEl.remove();
      if (opts.focusTarget && this.targetEl && this.targetEl.isConnected) {
        try { this.targetEl.focus({ preventScroll: true }); } catch (e) {}
      }
    }
}

AardvarkInlineDictation.installFocusTracker();
globalThis.AardvarkInlineDictation = AardvarkInlineDictation;
if (typeof module !== 'undefined' && module.exports) module.exports = AardvarkInlineDictation;