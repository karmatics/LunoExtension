let ytService = null;
try {
  importScripts('services/YouTubeService.js');
  ytService = new YouTubeService();
  ytService.init();
} catch (e) {
  console.error('[LunoExtension] YouTubeService bootstrap failed:', e);
}

const DICTATION_STACK = [
  { global: 'DictationLattice', file: 'vendor/dictation/DictationLattice.js' },
  { global: 'DictationPolicy', file: 'vendor/dictation/DictationPolicy.js' },
  { global: 'DictationVoiceEditor', file: 'vendor/dictation/DictationVoiceEditor.js' },
  { global: 'DictationEngineAdapter', file: 'vendor/dictation/DictationEngineAdapter.js' },
  { global: 'LatticeOverlaySvg', file: 'vendor/dictation/LatticeOverlaySvg.js' },
  { global: 'LatticeSurface', file: 'vendor/dictation/LatticeSurface.js' },
  { global: 'DictationTimelineDrawer', file: 'vendor/dictation/DictationTimelineDrawer.js' },
  { global: 'SiteAdapters', file: 'features/SiteAdapters.js' },
  { global: 'TargetTether', file: 'features/TargetTether.js' },
  { global: 'AardvarkInlineDictation', file: 'features/AardvarkInlineDictation.js' }
];

const SITE_BRIDGE_VERSION = '2.2.0';

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      if (chrome.runtime.lastError) {}
      chrome.contextMenus.create({
        id: 'luno-dictate-field',
        title: '🎙️ Lattice Dictate in this field',
        contexts: ['editable']
      }, () => { if (chrome.runtime.lastError) {} });
      chrome.contextMenus.create({
        id: 'luno-pin-target',
        title: '🎯 Drop Dictation Target Pin',
        contexts: ['page', 'editable']
      }, () => { if (chrome.runtime.lastError) {} });
    });
  } catch (_) {}
}

chrome.runtime.onInstalled?.addListener(() => setupContextMenus());
chrome.runtime.onStartup?.addListener(() => setupContextMenus());

chrome.contextMenus?.onClicked?.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'luno-dictate-field') {
    await injectDictation(tab.id, 'toggle');
  } else if (info.menuItemId === 'luno-pin-target') {
    await injectDictation(tab.id, 'pin');
  }
});

async function injectDictation(tabId, mode = 'toggle') {
  if (!tabId) return { ok: false, error: 'No active tab' };
  const [loadedCheck] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (names) => names.map(n => typeof globalThis[n] !== 'undefined'),
    args: [DICTATION_STACK.map(item => item.global)]
  });
  const loaded = Array.isArray(loadedCheck?.result) ? loadedCheck.result : [];
  const missingFiles = DICTATION_STACK.filter((_, i) => !loaded[i]).map(item => item.file);
  if (missingFiles.length > 0) {
    await chrome.scripting.executeScript({ target: { tabId }, files: missingFiles });
  }
  const [runRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (m) => {
      try {
        if (m === 'pin' && typeof TargetTether !== 'undefined') {
          TargetTether.getInstance().startPinDrop((el) => {
            if (typeof AardvarkInlineDictation !== 'undefined') AardvarkInlineDictation.toggle({ targetEl: el });
          });
          return { ok: true, mode: 'pin' };
        }
        if (typeof AardvarkInlineDictation === 'undefined') {
          return { ok: false, error: 'AardvarkInlineDictation not defined after injection' };
        }
        const inst = AardvarkInlineDictation.toggle();
        return {
          ok: true,
          opened: Boolean(inst),
          hasTarget: Boolean(inst?.targetEl),
          siteAdapter: inst?.siteAdapter?.id || null,
          hasHost: Boolean(document.querySelector('.aardvark-inline-dictation-host')),
          hasPicker: Boolean(document.querySelector('.aardvark-field-picker-bar'))
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err), stack: String(err?.stack || '').slice(0, 400) };
      }
    },
    args: [mode]
  });
  const detail = runRes?.result || { ok: false, error: 'Empty executeScript result' };
  return { ...detail, missingFilesCount: missingFiles.length };
}

async function runTabBridgeRpc(req) {
  const tabs = await chrome.tabs.query({});
  if (req.op === 'listTabs') {
    return {
      ok: true,
      result: tabs
        .filter(t => t.url && /^https?:\/\//.test(t.url))
        .map(t => ({ id: t.id, title: t.title || '', url: t.url, active: Boolean(t.active) }))
    };
  }

  let target = req.tabId ? tabs.find(t => t.id === req.tabId) : null;
  if (!target && req.urlMatch) {
    const q = String(req.urlMatch).toLowerCase();
    target = tabs.find(t => (t.url || '').toLowerCase().includes(q));
  }
  if (!target?.id) return { ok: false, error: `No open tab matched "${req.urlMatch || req.tabId}"` };

  if (req.op === 'launchDictation') {
    const res = await injectDictation(target.id, req.args?.mode || 'toggle');
    return { ok: Boolean(res?.ok), error: res?.error || null, result: { ...res, launched: Boolean(res?.ok), tabId: target.id, title: target.title } };
  }

  const [stateCheck] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: () => ({
      ver: (typeof SiteBridge !== 'undefined' && SiteBridge.VERSION) ? SiteBridge.VERSION : null,
      hasAdapters: typeof SiteAdapters !== 'undefined',
      hasTether: typeof TargetTether !== 'undefined'
    })
  });

  const info = stateCheck?.result || {};
  const filesToInject = [];
  if (!info.hasAdapters) filesToInject.push('features/SiteAdapters.js');
  if (!info.hasTether) filesToInject.push('features/TargetTether.js');
  if (info.ver !== SITE_BRIDGE_VERSION) filesToInject.push('features/SiteBridge.js');

  if (filesToInject.length > 0) {
    await chrome.scripting.executeScript({
      target: { tabId: target.id },
      files: filesToInject
    });
  }

  const [execRes] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: async (op, args) => {
      if (typeof SiteBridge === 'undefined') return { ok: false, error: 'SiteBridge unavailable' };
      const inst = SiteBridge.getInstance();
      return await inst._handleRpc({ op, args: args || {} });
    },
    args: [req.op, req.args || {}]
  });
  return execRes?.result || { ok: false, error: 'Empty tab RPC result' };
}

chrome.commands?.onCommand?.addListener(async (command) => {
  if (command !== 'toggle-dictation') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await injectDictation(tab.id, 'toggle');
});

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || !req.action) return;
  const resolveTabId = async () => {
    if (sender?.tab?.id) return sender.tab.id;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id || null;
  };

  if (req.action === 'injectDictationHere' || req.action === 'startTargetPin') {
    resolveTabId()
      .then(id => injectDictation(id, req.action === 'startTargetPin' ? 'pin' : 'toggle'))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'openAardvarkPlaylist') {
    if (!ytService) return sendResponse({ ok: false, error: 'YouTubeService unavailable' });
    ytService.ensurePlayerTab()
      .then(tabId => sendResponse({ ok: Boolean(tabId), tabId }))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'scrapeActiveSite') {
    resolveTabId().then(async (tabId) => {
      if (!tabId) return sendResponse({ ok: false, error: 'No active tab' });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => (typeof SiteBridge !== 'undefined' ? SiteBridge.scrapeAndCopyStructure() : null)
      });
      sendResponse({ ok: true, data: r?.result || null });
    }).catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'LUNO_TAB_RPC') {
    runTabBridgeRpc(req)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'YOLO_RPC_REQ_RELAY' && req.targetTabId) {
    chrome.tabs.sendMessage(req.targetTabId, req.payload, (resp) => {
      sendResponse(resp || { ok: false, error: chrome.runtime.lastError?.message || 'No response' });
    });
    return true;
  }
});