/**
 * SiteAdapters: Centralized per-site dictation adapter registry.
 * Defines target detection, Shadow DOM helpers, editor framework identification,
 * rich-caret vs replace policy, overlay docking geometry, and scoped submit actions.
 */
class SiteAdapters {
  static VERSION = '1.4.0';

  static getDeepActiveElement(root = document) {
    let cur = root?.activeElement || null;
    let depth = 0;
    while (cur && cur.shadowRoot && cur.shadowRoot.activeElement && depth < 10) {
      cur = cur.shadowRoot.activeElement;
      depth++;
    }
    return cur;
  }

  static getEventTarget(e) {
    if (!e) return null;
    if (typeof e.composedPath === 'function') {
      const path = e.composedPath();
      if (path && path.length && path[0] && path[0].nodeType === 1) return path[0];
    }
    return e.target || null;
  }

  static querySelectorAllDeep(selector, root = document, maxDepth = 4) {
    const out = [];
    const seen = new Set();
    const visit = (node, depth) => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      try {
        for (const el of node.querySelectorAll(selector)) {
          if (!seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        }
      } catch (_) {}
      if (depth >= maxDepth) return;
      try {
        for (const el of node.querySelectorAll('*')) {
          if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
        }
      } catch (_) {}
    };
    visit(root, 0);
    return out;
  }

  static closestPiercingShadow(el, selector) {
    let cur = el;
    let guard = 0;
    while (cur && guard++ < 25) {
      if (cur.nodeType === 1) {
        if (typeof cur.matches === 'function' && cur.matches(selector)) return cur;
        const found = typeof cur.closest === 'function' ? cur.closest(selector) : null;
        if (found) return found;
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        const root = cur.getRootNode?.();
        cur = root && root.host ? root.host : null;
      }
    }
    return null;
  }

  static isVisible(el, requireViewport = false) {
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

  static detectFramework(el) {
    if (!el || el.nodeType !== 1) return 'unknown';
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') return 'native';
    if (el.classList?.contains('doc') && (el.getAttribute('data-kind') === 'doc' || el.querySelector?.('.section'))) {
      return 'quora-doc';
    }
    if (el.classList?.contains('ProseMirror') || el.classList?.contains('tiptap') || el.closest?.('.ProseMirror')) {
      return 'prosemirror';
    }
    if (el.hasAttribute?.('data-lexical-editor') || el.querySelector?.('[data-lexical-text="true"]') || el.closest?.('shreddit-composer')) {
      return 'lexical';
    }
    if (el.classList?.contains('public-DraftEditor-content') || el.querySelector?.('[data-contents="true"], [data-block="true"]')) {
      return 'draftjs';
    }
    return 'contenteditable';
  }

  static isGrokComposerEl(el) {
    if (!el || el.nodeType !== 1) return false;
    return Boolean(
      el.closest?.('[data-grok-composer]') ||
      (el.getAttribute?.('aria-label') === 'Ask anything' && el.hasAttribute?.('data-lexical-editor'))
    );
  }

  static _findFirstVisible(selectors, scope = document, useShadow = false) {
    for (const sel of selectors) {
      try {
        const nodes = useShadow
          ? this.querySelectorAllDeep(sel, scope)
          : [...scope.querySelectorAll(sel)];
        for (const el of nodes) {
          if (this.isVisible(el, false) && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
            return el;
          }
        }
      } catch (_) {}
    }
    return null;
  }

  static _defaultSubmit(adapter, targetEl) {
    const scope = (adapter.getSubmitScope && targetEl ? adapter.getSubmitScope(targetEl) : null)
      || targetEl?.closest?.('form, fieldset, [role="dialog"]')
      || document;

    const selectors = (typeof adapter.getSubmitSelectors === 'function' && targetEl)
      ? adapter.getSubmitSelectors(targetEl)
      : (adapter.submitSelectors || []);

    const btn = this._findFirstVisible(selectors, scope, Boolean(adapter.shadowDom))
      || (scope !== document ? this._findFirstVisible(selectors, document, Boolean(adapter.shadowDom)) : null);

    if (btn) {
      btn.click();
      return { ok: true, method: 'button-click', label: btn.getAttribute('aria-label') || btn.textContent?.trim() || '' };
    }

    const kf = (typeof adapter.getSubmitKeyFallback === 'function' && targetEl)
      ? adapter.getSubmitKeyFallback(targetEl)
      : adapter.submitKeyFallback;

    if (targetEl && targetEl.isConnected && kf) {
      targetEl.focus({ preventScroll: true });
      targetEl.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        ctrlKey: Boolean(kf.ctrlOrMeta),
        metaKey: Boolean(kf.ctrlOrMeta),
        bubbles: true,
        cancelable: true
      }));
      return { ok: true, method: 'key-fallback' };
    }
    return { ok: false, error: 'Submit control not found or disabled' };
  }

  static ADAPTERS = [
    {
      id: 'aistudio',
      name: 'Google AI Studio',
      accent: 'rgba(56, 189, 248, 0.78)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h.includes('aistudio.google.com'),
      preferredSelectors: [
        'textarea[aria-label*="prompt" i]',
        'ms-prompt-box textarea',
        'ms-autosize-textarea textarea',
        'textarea'
      ],
      submitSelectors: [
        'ms-run-button button.ctrl-enter-submits',
        'ms-run-button button',
        'button[aria-label*="Run" i]'
      ],
      submitKeyFallback: { ctrlOrMeta: true },
      isComposerField: (el) => Boolean(el && el.closest?.('ms-prompt-box')),
      getSubmitScope: () => document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const containerEl = el.closest('div.prompt-box-container.composer-surface') || el.closest('ms-prompt-box') || el;
        return {
          mode: 'composer-dock',
          containerEl,
          accent: this.accent,
          className: 'aistudio-docked',
          showSubmitBtn: true,
          submitLabel: '🚀 Run ⌘↵',
          submitTitle: 'Sync to AI Studio prompt & Run [Cmd/Ctrl+Enter]',
          submitOnModEnter: true,
          statusText: '⚡ Live Mirror -> AI Studio',
          placeholder: 'Speak or type your AI Studio prompt… (Cmd/Ctrl+Enter to Run)'
        };
      }
    },
    {
      id: 'claude',
      name: 'Claude',
      accent: 'rgba(217, 119, 87, 0.85)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h === 'claude.ai' || h.endsWith('.claude.ai'),
      preferredSelectors: [
        'div#box.ProseMirror[contenteditable="true"]',
        '[data-testid="chat-input"][contenteditable="true"]',
        'fieldset[data-cds="ChatComposer"] [contenteditable="true"]',
        'div.ProseMirror[contenteditable="true"]'
      ],
      submitSelectors: [
        'button[aria-label="Send message"]',
        'button[aria-label*="Send" i]',
        'button[data-testid*="send" i]',
        'button[type="submit"]'
      ],
      submitKeyFallback: { ctrlOrMeta: false },
      isComposerField: (el) => Boolean(
        el && (
          el.id === 'box' ||
          el.getAttribute?.('data-testid') === 'chat-input' ||
          el.closest?.('fieldset[data-cds="ChatComposer"], form[data-composer-card-holder]')
        )
      ),
      getSubmitScope: (el) => el?.closest?.('fieldset[data-cds="ChatComposer"], form[data-composer-card-holder], form') || document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const containerEl = el.closest('[data-cds-part="composer-card"]')
          || el.closest('fieldset[data-cds="ChatComposer"]')
          || el.closest('form')
          || el;
        return {
          mode: 'composer-dock',
          containerEl,
          accent: this.accent,
          showSubmitBtn: true,
          submitLabel: '🚀 Send ⌘↵',
          submitTitle: 'Sync to Claude & Send [Cmd/Ctrl+Enter]',
          submitOnModEnter: true,
          statusText: '⚡ Live Mirror -> Claude',
          placeholder: 'Speak or type your prompt to Claude… (Cmd/Ctrl+Enter to Send)'
        };
      }
    },
    {
      id: 'chatgpt',
      name: 'ChatGPT',
      accent: 'rgba(16, 185, 129, 0.82)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h.includes('chatgpt.com') || h.includes('chat.openai.com'),
      preferredSelectors: [
        'div#prompt-textarea[contenteditable="true"]',
        'textarea#prompt-textarea',
        'textarea#mobile-composer-prompt',
        'form textarea[name="prompt"]',
        'div.ProseMirror[contenteditable="true"]',
        'textarea'
      ],
      submitSelectors: [
        'button[data-testid="send-button"]',
        'button[aria-label="Send prompt"]',
        'button[aria-label="Send message"]',
        'button[aria-label*="Send" i]',
        'button[type="submit"]'
      ],
      submitKeyFallback: { ctrlOrMeta: false },
      isComposerField: (el) => Boolean(
        el && (
          el.id === 'prompt-textarea' ||
          el.id === 'mobile-composer-prompt' ||
          el.hasAttribute?.('data-mobile-composer-prompt') ||
          el.closest?.('form[data-mobile-composer], [data-composer-primary], form[data-type="unified-composer"]')
        )
      ),
      getSubmitScope: (el) => el?.closest?.('form') || document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const containerEl = el.closest('form') || el.closest('[data-composer-primary]') || el;
        return {
          mode: 'composer-dock',
          containerEl,
          accent: this.accent,
          showSubmitBtn: true,
          submitLabel: '🚀 Send ⌘↵',
          submitTitle: 'Sync to ChatGPT & Send [Cmd/Ctrl+Enter]',
          submitOnModEnter: true,
          statusText: '⚡ Live Mirror -> ChatGPT',
          placeholder: 'Speak or type your ChatGPT prompt… (Cmd/Ctrl+Enter to Send)'
        };
      }
    },
    {
      id: 'grok',
      name: 'Grok',
      accent: 'rgba(148, 163, 184, 0.88)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h, p) => h.includes('grok.com') || ((h === 'x.com' || h.endsWith('.x.com')) && /^\/i\/grok/i.test(p || '')),
      preferredSelectors: [
        'fieldset[data-grok-composer] [contenteditable="true"][role="textbox"]',
        'div[aria-label="Ask anything"][data-lexical-editor="true"]',
        'div.tiptap.ProseMirror[contenteditable="true"]',
        'textarea[aria-label*="Grok" i]',
        'div.ProseMirror[contenteditable="true"]',
        'form textarea',
        'form [contenteditable="true"][role="textbox"]',
        'textarea'
      ],
      submitSelectors: [
        'button[aria-label="Submit"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="Grok" i][type="submit"]',
        'button[type="submit"]'
      ],
      submitKeyFallback: { ctrlOrMeta: false },
      isComposerField: (el) => Boolean(
        el && (
          SiteAdapters.isGrokComposerEl(el) ||
          el.classList?.contains('ProseMirror') ||
          el.closest?.('form') ||
          el.tagName === 'TEXTAREA'
        )
      ),
      getSubmitScope: (el) => el?.closest?.('[data-grok-composer], form') || document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const containerEl = el.closest('[data-grok-composer]') || el.closest('form') || el;
        return {
          mode: 'composer-dock',
          containerEl,
          accent: this.accent,
          showSubmitBtn: true,
          submitLabel: '🚀 Send ⌘↵',
          submitTitle: 'Sync to Grok & Send [Cmd/Ctrl+Enter]',
          submitOnModEnter: true,
          statusText: '⚡ Live Mirror -> Grok',
          placeholder: 'Speak or type your Grok prompt… (Cmd/Ctrl+Enter to Send)'
        };
      }
    },
    {
      id: 'quora',
      name: 'Quora',
      accent: 'rgba(239, 68, 68, 0.78)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h.includes('quora.com'),
      preferredSelectors: [
        '[role="dialog"] div.doc[contenteditable="true"]',
        'div.doc[contenteditable="true"]',
        '.doc[contenteditable="true"]',
        '[data-placeholder*="Write" i]',
        '[role="textbox"][contenteditable="true"]',
        '[contenteditable="true"]'
      ],
      submitSelectors: [
        '[role="dialog"] button[aria-label*="Post" i]',
        'button[aria-label*="Post" i]',
        'button[aria-label*="Submit" i]'
      ],
      submitKeyFallback: null,
      isComposerField: (el) => Boolean(el && el.classList?.contains('doc')),
      shouldUseRichCaretMode(el) {
        if (!el || !el.isContentEditable) return false;
        const ph = (el.getAttribute('data-placeholder') || el.getAttribute('placeholder') || '').toLowerCase();
        if (ph.includes('comment')) {
          return Boolean(el.querySelector('img, figure, video, blockquote, pre'));
        }
        const hasRichMedia = Boolean(el.querySelector('img, figure, video, audio, blockquote, pre, a, hr'));
        const multiBlock = el.querySelectorAll('.section').length > 1;
        const tallEditor = el.getBoundingClientRect().height > 120;
        return hasRichMedia || multiBlock || tallEditor;
      },
      getDockSpec(el) {
        if (!el || !el.classList?.contains('doc')) return { mode: 'overlay' };
        const r = el.getBoundingClientRect();
        const isCompactComment = r.height < 64;
        if (isCompactComment) {
          return {
            mode: 'above',
            containerEl: el,
            accent: this.accent,
            showSubmitBtn: false,
            submitOnModEnter: false,
            statusText: '💬 Quora Comment · Synced',
            placeholder: 'Dictate your Quora comment…'
          };
        }
        return {
          mode: 'overlay',
          containerEl: el,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '📍 Quora Answer · Insert at cursor (photos safe)',
          placeholder: 'Dictate new text to insert at cursor (photos & formatting stay intact)…'
        };
      }
    },
    {
      id: 'gmail',
      name: 'Gmail',
      accent: 'rgba(59, 130, 246, 0.78)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h.includes('mail.google.com'),
      preferredSelectors: [
        'div[aria-label="Message Body"][contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]'
      ],
      submitSelectors: [
        'div[role="button"][aria-label^="Send" i]',
        '[data-tooltip^="Send" i][role="button"]'
      ],
      submitKeyFallback: { ctrlOrMeta: true },
      isComposerField: (el) => Boolean(el && el.getAttribute?.('aria-label') === 'Message Body'),
      shouldUseRichCaretMode(el) {
        if (!el || !el.isContentEditable) return false;
        const hasRichMedia = Boolean(el.querySelector('img, table, blockquote, a, .gmail_signature, .gmail_quote'));
        const tallEditor = el.getBoundingClientRect().height > 120;
        return hasRichMedia || tallEditor;
      },
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        return {
          mode: 'overlay',
          containerEl: el,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '✉️ Gmail Body · Insert at cursor (signature safe)',
          placeholder: 'Dictate into your email…'
        };
      }
    },
    {
      id: 'reddit',
      name: 'Reddit',
      accent: 'rgba(255, 69, 0, 0.82)',
      shadowDom: true,
      deferSyncUntilCommit: true,
      match: (h) => h === 'reddit.com' || h.endsWith('.reddit.com'),
      preferredSelectors: [
        'shreddit-composer div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"][role="textbox"][data-lexical-editor="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea[name="body"]',
        'textarea'
      ],
      submitSelectors: [
        '#comment-composer-submit-button',
        'button[slot="submit-button"]',
        'button[type="submit"]',
        'button[aria-label*="Comment" i]',
        'button[aria-label*="Post" i]'
      ],
      submitKeyFallback: { ctrlOrMeta: true },
      isComposerField: (el) => Boolean(
        el && (
          el.hasAttribute?.('data-lexical-editor') ||
          SiteAdapters.closestPiercingShadow(el, 'shreddit-composer, faceplate-textarea-input, form')
        )
      ),
      getSubmitScope: (el) => SiteAdapters.closestPiercingShadow(el, 'shreddit-composer, comment-composer-host, form, [role="dialog"]') || document,
      shouldUseRichCaretMode(el) {
        if (!el || !el.isContentEditable) return false;
        return Boolean(el.querySelector('img, figure, video, table'));
      },
      getDockSpec(el) {
        const containerEl = SiteAdapters.closestPiercingShadow(el, 'shreddit-composer, form') || el;
        const r = el.getBoundingClientRect();
        return {
          mode: r.height < 90 ? 'above' : 'overlay',
          containerEl,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '🟠 Reddit Composer · Click Done to commit',
          placeholder: 'Dictate your Reddit comment… (click Done to insert cleanly)'
        };
      }
    },
    {
      id: 'instagram',
      name: 'Instagram',
      accent: 'rgba(236, 72, 153, 0.85)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h === 'instagram.com' || h.endsWith('.instagram.com'),
      preferredSelectors: [
        'textarea[aria-label*="Add a comment" i]',
        'form textarea[placeholder*="comment" i]',
        'div[role="textbox"][contenteditable="true"][aria-label*="Message" i]',
        'div[role="textbox"][contenteditable="true"]',
        'textarea'
      ],
      submitSelectors: [
        'div[role="button"]:not([aria-disabled="true"])',
        'button[type="submit"]'
      ],
      submitKeyFallback: null,
      isComposerField: (el) => Boolean(
        el && (
          el.tagName === 'TEXTAREA' ||
          el.getAttribute?.('role') === 'textbox'
        )
      ),
      getSubmitScope: (el) => el?.closest?.('form, section, [role="dialog"]') || document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        const containerEl = el.closest('form') || el.closest('section') || el;
        return {
          mode: 'above',
          containerEl,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '📸 Instagram · Synced',
          placeholder: 'Dictate your Instagram comment or message…'
        };
      }
    },
    {
      id: 'youtube',
      name: 'YouTube',
      accent: 'rgba(255, 0, 51, 0.85)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h === 'youtube.com' || h.endsWith('.youtube.com'),
      preferredSelectors: [
        '#contenteditable-root[contenteditable="true"]',
        'ytd-commentbox [contenteditable="true"]',
        '[contenteditable="true"][aria-label*="comment" i]'
      ],
      submitSelectors: [
        'ytd-commentbox #submit-button button',
        '#submit-button button[aria-label*="Comment" i]',
        '#submit-button button[aria-label*="Reply" i]'
      ],
      submitKeyFallback: null,
      isComposerField: (el) => Boolean(el && (el.id === 'contenteditable-root' || el.closest?.('ytd-commentbox'))),
      getSubmitScope: (el) => el?.closest?.('ytd-commentbox') || document,
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const containerEl = el.closest('ytd-commentbox') || el;
        return {
          mode: 'above',
          containerEl,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '📺 YouTube Comment · Synced',
          placeholder: 'Dictate your YouTube comment…'
        };
      }
    },
    {
      id: 'x',
      name: 'X / Twitter',
      accent: 'rgba(29, 155, 240, 0.85)',
      shadowDom: false,
      deferSyncUntilCommit: false,
      match: (h) => h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com'),
      preferredSelectors: [
        '[role="dialog"] div[data-testid^="tweetTextarea_"][contenteditable="true"]',
        'div[data-testid^="tweetTextarea_"][contenteditable="true"]',
        'div.public-DraftEditor-content[contenteditable="true"]',
        'fieldset[data-grok-composer] [contenteditable="true"][role="textbox"]',
        'div[aria-label="Ask anything"][data-lexical-editor="true"]',
        '[role="textbox"][contenteditable="true"]'
      ],
      submitSelectors: [
        '[role="dialog"] button[data-testid="tweetButton"]',
        'button[data-testid="tweetButtonInline"]',
        'button[data-testid="tweetButton"]'
      ],
      getSubmitSelectors(el) {
        if (SiteAdapters.isGrokComposerEl(el)) {
          return [
            'button[aria-label*="Submit" i]',
            'button[aria-label*="Send" i]',
            'button[type="submit"]'
          ];
        }
        return this.submitSelectors;
      },
      getSubmitKeyFallback(el) {
        return SiteAdapters.isGrokComposerEl(el) ? { ctrlOrMeta: false } : { ctrlOrMeta: true };
      },
      isComposerField: (el) => Boolean(
        el && (
          SiteAdapters.isGrokComposerEl(el) ||
          String(el.getAttribute?.('data-testid') || '').startsWith('tweetTextarea_') ||
          el.classList?.contains('public-DraftEditor-content')
        )
      ),
      getSubmitScope(el) {
        if (SiteAdapters.isGrokComposerEl(el)) {
          return el.closest('[data-grok-composer]') || el.closest('fieldset') || document;
        }
        return el?.closest?.('[role="dialog"], [data-testid="primaryColumn"], main') || document;
      },
      shouldUseRichCaretMode: () => false,
      getDockSpec(el) {
        if (SiteAdapters.isGrokComposerEl(el)) {
          const containerEl = el.closest('[data-grok-composer]') || el.closest('fieldset') || el;
          return {
            mode: 'composer-dock',
            containerEl,
            accent: 'rgba(148, 163, 184, 0.88)',
            showSubmitBtn: true,
            submitLabel: '🚀 Send ⌘↵',
            submitTitle: 'Sync to Grok & Send [Cmd/Ctrl+Enter]',
            submitOnModEnter: true,
            statusText: '⚡ Live Mirror -> Grok',
            placeholder: 'Speak or type your Grok prompt… (Cmd/Ctrl+Enter to Send)'
          };
        }
        if (!this.isComposerField(el)) return { mode: 'overlay' };
        const r = el.getBoundingClientRect();
        return {
          mode: r.height < 80 ? 'above' : 'overlay',
          containerEl: el.closest('[data-testid="toolBar"]')?.parentElement || el,
          accent: this.accent,
          showSubmitBtn: false,
          submitOnModEnter: false,
          statusText: '𝕏 Composer · Synced',
          placeholder: 'Dictate your post or reply…'
        };
      }
    }
  ];

  static GENERIC = {
    id: 'generic',
    name: 'Generic Site',
    accent: 'rgba(0, 242, 254, 0.68)',
    shadowDom: false,
    deferSyncUntilCommit: false,
    match: () => true,
    preferredSelectors: [
      'textarea:not([disabled]):not([readonly])',
      '[role="textbox"][contenteditable="true"]',
      '[contenteditable="true"]',
      'input[type="text"]'
    ],
    submitSelectors: ['button[type="submit"]'],
    submitKeyFallback: null,
    isComposerField: () => false,
    shouldUseRichCaretMode(el) {
      if (!el || !el.isContentEditable) return false;
      const hasRichMedia = Boolean(el.querySelector('img, figure, video, audio, blockquote, pre, a, hr'));
      const multiBlock = el.querySelectorAll('.section, p').length > 1;
      const tallEditor = el.getBoundingClientRect().height > 120;
      return hasRichMedia || multiBlock || tallEditor;
    },
    getDockSpec: () => ({ mode: 'overlay' })
  };

  static resolve(
    host = (typeof location !== 'undefined' ? location.hostname : ''),
    pathname = (typeof location !== 'undefined' ? location.pathname : '')
  ) {
    const h = String(host || '').toLowerCase();
    const p = String(pathname || '');
    for (const adapter of this.ADAPTERS) {
      try {
        if (adapter.match(h, p)) return adapter;
      } catch (_) {}
    }
    return { ...this.GENERIC, name: h || 'Generic Site' };
  }

  static submit(adapter, targetEl) {
    const ad = adapter || this.resolve();
    if (typeof ad.submit === 'function') return ad.submit(targetEl);
    return this._defaultSubmit(ad, targetEl);
  }
}

globalThis.SiteAdapters = SiteAdapters;
if (typeof module !== 'undefined' && module.exports) module.exports = SiteAdapters;