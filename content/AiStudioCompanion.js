/**
 * AiStudioCompanion: Trusted-Types-safe Shadow DOM navigator & code-block assistant
 * for Google AI Studio (aistudio.google.com).
 * - Zero-open code inspection (reads collapsed #cdk-accordion-child-N pre>code directly).
 * - Counts exact LOC, extracts Luno container targets, detects & reconstructs broken fences.
 * - Anti-lag turn collapser using CSS content-visibility without mutating Angular DOM.
 */
class AiStudioCompanion {
  static VERSION = '1.0.0';
  static _instance = null;

  static getInstance() {
    if (!this._instance) this._instance = new AiStudioCompanion();
    return this._instance;
  }

  static parseContainers(codeText) {
      const src = String(codeText || '');
      const out = [];
      const tagRe = /<(script|template|style|svg)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(src)) !== null) {
        const tag = m[1].toLowerCase();
        const attrStr = m[2] || '';
        const getAttr = (name) => {
          const am = attrStr.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
          return am ? am[1] : null;
        };
        const file = getAttr('data-file');
        const type = getAttr('type');
        const action = getAttr('data-action');
        const method = getAttr('data-method');
        const kind = getAttr('data-kind');
        if (!file && type !== 'application/luno-request') continue;

        const shortName = file ? (file.includes('/') ? file.split('/').pop() : file) : 'request';
        let badge = '📄';
        if (type === 'application/luno-request') badge = '🤖';
        else if (action === 'run-server' || file === 'RUN: SERVER') badge = '⚡';
        else if (action === 'run-luno' || file === 'RUN: LUNO') badge = '🌙';
        else if (action === 'run-app' || /^RUN:\s*APP/i.test(file || '')) badge = '📱';
        else if (action === 'patch') badge = '🔧';
        else if (tag === 'template') badge = '🧩';
        else if (tag === 'style') badge = '🎨';

        out.push({ tag, file, shortName, action, method, kind, type, badge });
      }
      return out;
    }
  static analyzeCodeBlock(codeText, meta = {}) {
    const raw = String(codeText || '').trim();
    const lines = raw ? raw.split(/\r?\n/).length : 0;
    const openScripts = (raw.match(/<script\b[^>]*>/gi) || []).length;
    const closeScripts = (raw.match(new RegExp('</' + 'script>', 'gi')) || []).length;
    const openTemplates = (raw.match(/<template\b[^>]*>/gi) || []).length;
    const closeTemplates = (raw.match(/<\/template>/gi) || []).length;
    const openStyles = (raw.match(/<style\b[^>]*>/gi) || []).length;
    const closeStyles = (raw.match(/<\/style>/gi) || []).length;

    const unbalanced = (openScripts !== closeScripts) || (openTemplates !== closeTemplates) || (openStyles !== closeStyles);
    const containers = AiStudioCompanion.parseContainers(raw);

    return {
      ...meta,
      raw,
      lines,
      chars: raw.length,
      containers,
      hasLunoContainer: containers.length > 0,
      isBroken: unbalanced,
      brokenReason: unbalanced
        ? `Unbalanced tags (script ${openScripts}/${closeScripts}, template ${openTemplates}/${closeTemplates}, style ${openStyles}/${closeStyles})`
        : null
    };
  }

  static stitchTurnSegments(segments = []) {
    const FENCE = '`'.repeat(3);
    const closeTagRe = new RegExp('</' + '(?:script|template|style)>', 'i');
    const openContainerRe = /<(?:script|template|style|svg)\b[^>]*\b(?:data-file|data-action|type)\s*=\s*["'][^"']+["']/i;
    const fenceLineRe = new RegExp('^\\s*' + FENCE + '[a-z0-9_-]*\\s*$', 'i');

    const analyzedBlocks = [];
    let hasProseLeak = false;
    let firstContainerSeg = -1;
    let lastContainerSeg = -1;

    segments.forEach((seg, idx) => {
      const txt = String(seg?.text || '').trim();
      if (!txt) return;
      if (seg.kind === 'code') {
        const info = AiStudioCompanion.analyzeCodeBlock(txt, { segIdx: idx, lang: seg.lang || '' });
        analyzedBlocks.push(info);
        if (info.hasLunoContainer || info.isBroken || closeTagRe.test(txt)) {
          if (firstContainerSeg === -1) firstContainerSeg = idx;
          lastContainerSeg = idx;
        }
      } else {
        const leaked = openContainerRe.test(txt) || closeTagRe.test(txt);
        if (leaked) {
          hasProseLeak = true;
          if (firstContainerSeg === -1) firstContainerSeg = idx;
          lastContainerSeg = idx;
        }
      }
    });

    const brokenBlock = analyzedBlocks.some(b => b.isBroken);
    const isBroken = brokenBlock || hasProseLeak;

    let stitched = '';
    if (isBroken && firstContainerSeg !== -1 && lastContainerSeg >= firstContainerSeg) {
      const parts = [];
      for (let i = firstContainerSeg; i <= lastContainerSeg; i++) {
        const raw = String(segments[i]?.text || '').trim();
        if (!raw) continue;
        const cleaned = raw
          .split(/\r?\n/)
          .filter(line => !fenceLineRe.test(line))
          .join('\n')
          .trim();
        if (cleaned) parts.push(cleaned);
      }
      stitched = parts.join('\n\n');
    } else if (analyzedBlocks.length) {
      stitched = analyzedBlocks.map(b => b.raw).join('\n\n');
    }

    const stitchedCheck = AiStudioCompanion.analyzeCodeBlock(stitched);
    return {
      isBroken,
      hasProseLeak,
      blocks: analyzedBlocks,
      stitched,
      stitchedClean: Boolean(stitched && !stitchedCheck.isBroken),
      containers: stitchedCheck.containers.length
        ? stitchedCheck.containers
        : analyzedBlocks.flatMap(b => b.containers)
    };
  }

  constructor() {
    this.hostEl = null;
    this.shadow = null;
    this.pillEl = null;
    this.drawerEl = null;
    this.listEl = null;
    this.tokenEl = null;
    this.collapseOldBtn = null;
    this._open = false;
    this._modelOnly = true;
    this._oldCollapsed = false;
    this._turns = [];
    this._observer = null;
    this._refreshTimer = 0;
    this._started = false;
  }

  start() {
    if (this._started || typeof document === 'undefined') return;
    this._started = true;
    this._injectPageStyles();
    this._buildUi();
    this.refresh();
    this._installObserver();
  }

  _injectPageStyles() {
    if (document.getElementById('luno-ais-turn-styles')) return;
    const style = document.createElement('style');
    style.id = 'luno-ais-turn-styles';
    style.textContent = `
      ms-chat-turn.luno-ais-turn-collapsed {
        content-visibility: auto !important;
        contain-intrinsic-size: 48px !important;
        max-height: 52px !important;
        overflow: hidden !important;
        opacity: 0.52 !important;
        border-left: 3px solid rgba(56, 189, 248, 0.65) !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        transition: opacity 160ms ease !important;
      }
      ms-chat-turn.luno-ais-turn-collapsed:hover {
        opacity: 0.88 !important;
      }
      ms-chat-turn.luno-ais-jump-flash {
        outline: 2px solid #00f2fe !important;
        box-shadow: 0 0 24px rgba(0, 242, 254, 0.35) !important;
        border-radius: 8px !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  _el(tag, cls = '', text = null) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== null && text !== undefined) e.textContent = String(text);
    return e;
  }

  _buildUi() {
    const old = document.getElementById('luno-ais-companion-host');
    if (old) old.remove();

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'luno-ais-companion-host';
    this.hostEl.setAttribute('data-style-exclude', 'true');
    this.hostEl.setAttribute('data-aardvark-ignore', 'true');
    this.hostEl.style.cssText = 'position:fixed;top:78px;right:18px;z-index:2147483635;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;';

    this.shadow = this.hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e2e8f0; }
      * { box-sizing: border-box; }
      .pill {
        pointer-events: auto;
        display: inline-flex; align-items: center; gap: 7px;
        padding: 6px 11px; border-radius: 999px;
        background: rgba(9, 13, 24, 0.92);
        border: 1.4px solid rgba(56, 189, 248, 0.62);
        color: #e2e8f0; font-size: 11.5px; font-weight: 700;
        cursor: pointer; user-select: none;
        box-shadow: 0 8px 24px rgba(0,0,0,0.55), 0 0 16px rgba(56,189,248,0.18);
        backdrop-filter: blur(12px);
        transition: border-color 140ms ease, transform 140ms ease;
      }
      .pill:hover { border-color: #00f2fe; transform: translateY(-1px); }
      .pill-broken { background: rgba(245,158,11,0.22); border: 1px solid #f59e0b; color: #fde68a; border-radius: 999px; padding: 1px 6px; font-size: 10px; }
      .drawer {
        pointer-events: auto;
        width: 356px; max-height: 76vh;
        display: none; flex-direction: column;
        background: rgba(9, 13, 24, 0.96);
        border: 1.5px solid rgba(56, 189, 248, 0.65);
        border-radius: 12px;
        box-shadow: 0 20px 54px rgba(0,0,0,0.82), 0 0 24px rgba(56,189,248,0.16);
        backdrop-filter: blur(16px);
        overflow: hidden;
      }
      .drawer.open { display: flex; }
      .hdr {
        display: flex; align-items: center; gap: 6px;
        padding: 8px 10px;
        background: rgba(15, 23, 42, 0.94);
        border-bottom: 1px solid rgba(255,255,255,0.09);
      }
      .hdr-title { font-size: 12px; font-weight: 800; color: #38bdf8; flex: 1; }
      .tokens { font-size: 10px; color: #94a3b8; }
      .bar {
        display: flex; flex-wrap: wrap; gap: 5px;
        padding: 7px 10px;
        background: rgba(12, 18, 32, 0.85);
        border-bottom: 1px solid rgba(255,255,255,0.07);
      }
      .btn {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 4px 8px; border-radius: 6px;
        border: 1px solid rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.06);
        color: #e2e8f0; font: inherit; font-size: 10.5px; font-weight: 700;
        cursor: pointer; transition: background 120ms ease, border-color 120ms ease;
      }
      .btn:hover { background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #fff; }
      .btn.pri { background: rgba(14,165,233,0.22); border-color: rgba(56,189,248,0.7); color: #7dd3fc; }
      .btn.warn { background: rgba(245,158,11,0.22); border-color: rgba(245,158,11,0.75); color: #fde68a; }
      .btn.ok { background: rgba(16,185,129,0.24); border-color: rgba(52,211,153,0.75); color: #6ee7b7; }
      .btn.active { background: rgba(56,189,248,0.28); border-color: #00f2fe; color: #fff; }
      .list {
        flex: 1; overflow-y: auto; padding: 8px 10px;
        display: flex; flex-direction: column; gap: 7px;
      }
      .card {
        background: rgba(17, 24, 39, 0.88);
        border: 1px solid rgba(255,255,255,0.09);
        border-radius: 9px; padding: 8px 9px;
        display: flex; flex-direction: column; gap: 6px;
      }
      .card.broken { border-color: rgba(245, 158, 11, 0.72); background: rgba(45, 29, 8, 0.45); }
      .card-top { display: flex; align-items: center; gap: 6px; font-size: 11px; }
      .role { font-weight: 800; color: #38bdf8; }
      .role.user { color: #a78bfa; }
      .meta { color: #94a3b8; font-size: 10.5px; margin-left: auto; }
      .snippet { font-size: 10.5px; color: #cbd5e1; line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
      .chips { display: flex; flex-wrap: wrap; gap: 4px; }
      .chip {
        font-size: 10px; padding: 2px 6px; border-radius: 5px;
        background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.32);
        color: #bae6fd; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .chip.warn { background: rgba(245,158,11,0.18); border-color: rgba(245,158,11,0.55); color: #fde68a; }
      .actions { display: flex; flex-wrap: wrap; gap: 5px; }
      .empty { color: #64748b; font-size: 11px; text-align: center; padding: 18px 8px; }
    `;

    this.pillEl = this._el('button', 'pill');
    this.pillEl.type = 'button';
    this.pillEl.title = 'Open Luno AI Studio Companion (Zero-open Code Inspector & Lag Reducer)';
    this.pillEl.onclick = () => this.toggleDrawer();

    this.drawerEl = this._el('div', 'drawer');

    const hdr = this._el('div', 'hdr');
    const title = this._el('span', 'hdr-title', '🌙 AI Studio Companion');
    this.tokenEl = this._el('span', 'tokens', '');
    const refreshBtn = this._el('button', 'btn', '🔄');
    refreshBtn.type = 'button';
    refreshBtn.title = 'Rescan turns & code blocks';
    refreshBtn.onclick = () => this.refresh();
    const closeBtn = this._el('button', 'btn', '✕');
    closeBtn.type = 'button';
    closeBtn.onclick = () => this.toggleDrawer(false);
    hdr.append(title, this.tokenEl, refreshBtn, closeBtn);

    const bar = this._el('div', 'bar');
    const copyLatestBtn = this._el('button', 'btn pri', '📋 Copy Latest');
    copyLatestBtn.type = 'button';
    copyLatestBtn.title = 'Copy latest model code block (auto-fixes broken fences without opening)';
    copyLatestBtn.onclick = () => this._copyLatestCode(copyLatestBtn);

    this.collapseOldBtn = this._el('button', 'btn', '⚡ Collapse Old');
    this.collapseOldBtn.type = 'button';
    this.collapseOldBtn.title = 'Collapse older turns (keeps latest 4 open) to eliminate AI Studio lag';
    this.collapseOldBtn.onclick = () => this.toggleCollapseOldTurns();

    const filterBtn = this._el('button', 'btn active', '🤖 Models');
    filterBtn.type = 'button';
    filterBtn.title = 'Toggle between Model responses only vs All turns';
    filterBtn.onclick = () => {
      this._modelOnly = !this._modelOnly;
      filterBtn.textContent = this._modelOnly ? '🤖 Models' : '💬 All';
      filterBtn.classList.toggle('active', this._modelOnly);
      this._renderList();
    };

    bar.append(copyLatestBtn, this.collapseOldBtn, filterBtn);

    this.listEl = this._el('div', 'list');
    this.drawerEl.append(hdr, bar, this.listEl);
    this.shadow.append(style, this.pillEl, this.drawerEl);
    (document.body || document.documentElement).appendChild(this.hostEl);
  }

  toggleDrawer(force = null) {
    this._open = force === null ? !this._open : Boolean(force);
    this.drawerEl?.classList.toggle('open', this._open);
    if (this._open) this.refresh();
  }

  _installObserver() {
    if (this._observer || typeof MutationObserver === 'undefined') return;
    const schedule = () => {
      if (this._refreshTimer) return;
      this._refreshTimer = setTimeout(() => {
        this._refreshTimer = 0;
        this.refresh();
      }, 900);
    };
    this._observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.target && (m.target === this.hostEl || this.hostEl?.contains(m.target))) continue;
        schedule();
        break;
      }
    });
    this._observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  _collectTurnSegments(turnEl) {
    const segments = [];
    const codeNodes = [...turnEl.querySelectorAll('ms-code-block')];
    const cmarkNodes = [...turnEl.querySelectorAll('ms-cmark-node')];

    if (cmarkNodes.length) {
      const seenCode = new Set();
      for (const cm of cmarkNodes) {
        for (const child of cm.children) {
          if (child.tagName === 'MS-CODE-BLOCK' || child.querySelector?.('ms-code-block')) {
            const cbs = child.tagName === 'MS-CODE-BLOCK' ? [child] : [...child.querySelectorAll('ms-code-block')];
            for (const cb of cbs) {
              if (seenCode.has(cb)) continue;
              seenCode.add(cb);
              const body = cb.querySelector('pre code, pre') || cb;
              segments.push({
                kind: 'code',
                lang: cb.getAttribute('data-test-language') || '',
                text: body.textContent || ''
              });
            }
          } else {
            const clone = child.cloneNode(true);
            clone.querySelectorAll('ms-code-block, .inline-code, code').forEach(n => n.remove());
            const t = (clone.textContent || '').trim();
            if (t) segments.push({ kind: 'prose', text: t });
          }
        }
      }
      for (const cb of codeNodes) {
        if (seenCode.has(cb)) continue;
        const body = cb.querySelector('pre code, pre') || cb;
        segments.push({
          kind: 'code',
          lang: cb.getAttribute('data-test-language') || '',
          text: body.textContent || ''
        });
      }
    } else {
      for (const cb of codeNodes) {
        const body = cb.querySelector('pre code, pre') || cb;
        segments.push({
          kind: 'code',
          lang: cb.getAttribute('data-test-language') || '',
          text: body.textContent || ''
        });
      }
    }
    return segments;
  }

  scanTurns() {
    const turnEls = [...document.querySelectorAll('ms-chat-turn')];
    const out = [];

    turnEls.forEach((el, idx) => {
      const isThoughtOnly = Boolean(
        (el.classList.contains('thought-activity-host') || el.querySelector('ms-thought-chunk, ms-agent-activity-steps')) &&
        !el.querySelector('ms-code-block, ms-text-chunk p')
      );
      if (isThoughtOnly) return;

      const role = el.classList.contains('user-turn')
        ? 'User'
        : (el.classList.contains('agent-turn')
            ? 'Model'
            : (el.getAttribute('data-turn-role') || el.querySelector('[data-turn-role]')?.getAttribute('data-turn-role') || 'Model'));

      const segments = this._collectTurnSegments(el);
      const analysis = AiStudioCompanion.stitchTurnSegments(segments);
      const totalLoc = analysis.blocks.reduce((sum, b) => sum + b.lines, 0);

      const clone = el.cloneNode(true);
      clone.querySelectorAll('ms-code-block, pre, ms-thought-chunk, ms-agent-activity-steps, .turn-footer, button, mat-icon').forEach(n => n.remove());
      const prose = (clone.textContent || '').replace(/\s+/g, ' ').trim();

      out.push({
        num: out.length + 1,
        domIndex: idx,
        id: el.id || `turn-${idx}`,
        el,
        role,
        prose,
        blockCount: analysis.blocks.length,
        totalLoc,
        isBroken: analysis.isBroken,
        containers: analysis.containers,
        stitched: analysis.stitched,
        blocks: analysis.blocks,
        collapsed: el.classList.contains('luno-ais-turn-collapsed')
      });
    });

    this._turns = out;
    return out;
  }

  refresh() {
    const turns = this.scanTurns();
    const modelTurns = turns.filter(t => t.role !== 'User');
    const totalBlocks = turns.reduce((s, t) => s + t.blockCount, 0);
    const brokenCount = turns.filter(t => t.isBroken).length;

    if (this.pillEl) {
      this.pillEl.textContent = '';
      this.pillEl.append(document.createTextNode(`🌙 ${modelTurns.length} replies · ${totalBlocks} blk`));
      if (brokenCount > 0) {
        this.pillEl.append(this._el('span', 'pill-broken', `🩹 ${brokenCount}`));
      }
    }

    if (this.tokenEl) {
      const tok = document.querySelector('ms-header ms-token-count')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      this.tokenEl.textContent = tok;
    }

    if (this._open) this._renderList();
  }

  _flashBtn(btn, label) {
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = label;
    btn.classList.add('ok');
    setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove('ok');
    }, 1200);
  }

  async _copyToClipboard(text, btn, okLabel = '✓ Copied') {
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      this._flashBtn(btn, okLabel);
      return true;
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        this._flashBtn(btn, okLabel);
        return true;
      } catch (e) {
        return false;
      }
    }
  }

  _copyLatestCode(btn) {
    this.refresh();
    for (let i = this._turns.length - 1; i >= 0; i--) {
      const t = this._turns[i];
      if (t.role !== 'User' && t.stitched) {
        this._copyToClipboard(t.stitched, btn, t.isBroken ? '🩹 Fixed!' : '✓ Copied');
        return;
      }
    }
    this._flashBtn(btn, 'No code');
  }

  _formatTurnMarkdown(turn) {
    const FENCE = '`'.repeat(3);
    const parts = [];
    if (turn.prose) parts.push(turn.prose);
    if (turn.isBroken && turn.stitched) {
      parts.push(`${FENCE}html\n${turn.stitched}\n${FENCE}`);
    } else {
      for (const b of turn.blocks) {
        parts.push(`${FENCE}${b.lang || 'html'}\n${b.raw}\n${FENCE}`);
      }
    }
    return parts.join('\n\n');
  }

  _setTurnCollapsed(turnEl, collapsed) {
    if (!turnEl) return;
    if (collapsed) {
      turnEl.classList.add('luno-ais-turn-collapsed');
      if (!turnEl.__lunoExpandClickBound) {
        turnEl.__lunoExpandClickBound = true;
        turnEl.addEventListener('click', (e) => {
          if (turnEl.classList.contains('luno-ais-turn-collapsed')) {
            e.stopPropagation();
            turnEl.classList.remove('luno-ais-turn-collapsed');
            this.refresh();
          }
        }, true);
      }
    } else {
      turnEl.classList.remove('luno-ais-turn-collapsed');
    }
  }

  toggleCollapseOldTurns(keepRecent = 4) {
    this._oldCollapsed = !this._oldCollapsed;
    const all = [...document.querySelectorAll('ms-chat-turn')];
    const cutoff = Math.max(0, all.length - keepRecent);
    all.forEach((el, idx) => {
      this._setTurnCollapsed(el, this._oldCollapsed && idx < cutoff);
    });
    if (this.collapseOldBtn) {
      this.collapseOldBtn.textContent = this._oldCollapsed ? '📖 Expand All' : '⚡ Collapse Old';
      this.collapseOldBtn.classList.toggle('active', this._oldCollapsed);
    }
    this.refresh();
  }

  _jumpToTurn(turnEl) {
    if (!turnEl || !turnEl.isConnected) return;
    this._setTurnCollapsed(turnEl, false);
    turnEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    turnEl.classList.add('luno-ais-jump-flash');
    setTimeout(() => turnEl.classList.remove('luno-ais-jump-flash'), 1600);
  }

  _renderList() {
    if (!this.listEl) return;
    this.listEl.textContent = '';

    const filtered = (this._modelOnly ? this._turns.filter(t => t.role !== 'User') : this._turns).slice().reverse();
    if (!filtered.length) {
      this.listEl.append(this._el('div', 'empty', 'No turns found yet.'));
      return;
    }

    for (const turn of filtered) {
      const card = this._el('div', 'card' + (turn.isBroken ? ' broken' : ''));

      const top = this._el('div', 'card-top');
      const roleEl = this._el('span', 'role' + (turn.role === 'User' ? ' user' : ''), `${turn.role === 'User' ? '👤' : '🤖'} #${turn.num}`);
      const metaTxt = turn.blockCount > 0 ? `${turn.blockCount} blk · ${turn.totalLoc} LOC` : 'prose only';
      const metaEl = this._el('span', 'meta', metaTxt);
      top.append(roleEl, metaEl);
      card.append(top);

      if (turn.prose) {
        card.append(this._el('div', 'snippet', turn.prose.slice(0, 140)));
      }

      if (turn.containers.length || turn.isBroken) {
        const chips = this._el('div', 'chips');
        if (turn.isBroken) {
          chips.append(this._el('span', 'chip warn', '🩹 Broken fence — stitch ready'));
        }
        const seen = new Set();
        for (const c of turn.containers) {
          const label = `${c.badge} ${c.shortName}${c.action === 'patch' ? ' [patch]' : ''}`;
          if (seen.has(label)) continue;
          seen.add(label);
          chips.append(this._el('span', 'chip', label));
          if (seen.size >= 6) break;
        }
        card.append(chips);
      }

      const actions = this._el('div', 'actions');
      if (turn.stitched) {
        const copyBtn = this._el('button', 'btn ' + (turn.isBroken ? 'warn' : 'pri'), turn.isBroken ? '🩹 Copy Fixed' : '📋 Copy Code');
        copyBtn.type = 'button';
        copyBtn.onclick = () => this._copyToClipboard(turn.stitched, copyBtn, turn.isBroken ? '🩹 Copied!' : '✓ Copied');
        actions.append(copyBtn);
      }

      const mdBtn = this._el('button', 'btn', '📝 Md');
      mdBtn.type = 'button';
      mdBtn.title = 'Copy whole turn Markdown';
      mdBtn.onclick = () => this._copyToClipboard(this._formatTurnMarkdown(turn), mdBtn);

      const jumpBtn = this._el('button', 'btn', '🎯 Jump');
      jumpBtn.type = 'button';
      jumpBtn.onclick = () => this._jumpToTurn(turn.el);

      const eyeBtn = this._el('button', 'btn', turn.collapsed ? '📖' : '👁️');
      eyeBtn.type = 'button';
      eyeBtn.title = turn.collapsed ? 'Expand this turn' : 'Collapse this turn to save layout cost';
      eyeBtn.onclick = () => {
        this._setTurnCollapsed(turn.el, !turn.el.classList.contains('luno-ais-turn-collapsed'));
        this.refresh();
      };

      actions.append(mdBtn, jumpBtn, eyeBtn);
      card.append(actions);
      this.listEl.append(card);
    }
  }
}

globalThis.AiStudioCompanion = AiStudioCompanion;
if (typeof module !== 'undefined' && module.exports) module.exports = AiStudioCompanion;

if (typeof window !== 'undefined' && typeof document !== 'undefined' && location?.hostname?.includes('aistudio.google.com')) {
  if (!window.__lunoAiStudioCompanionBooted) {
    window.__lunoAiStudioCompanionBooted = true;
    const boot = () => AiStudioCompanion.getInstance().start();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
}