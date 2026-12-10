const DICTATION_STACK = [
  'vendor/dictation/DictationLattice.js',
  'vendor/dictation/DictationPolicy.js',
  'vendor/dictation/DictationVoiceEditor.js',
  'vendor/dictation/DictationEngineAdapter.js',
  'vendor/dictation/LatticeOverlaySvg.js',
  'vendor/dictation/LatticeSurface.js',
  'vendor/dictation/DictationTimelineDrawer.js',
  'features/TargetTether.js',
  'features/AardvarkInlineDictation.js'
];

async function injectDictation(tabId, mode = 'toggle') {
  if (!tabId) return { ok: false, error: 'No active tab' };
  await chrome.scripting.executeScript({ target: { tabId }, files: DICTATION_STACK });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (m) => {
      if (m === 'pin' && typeof TargetTether !== 'undefined') {
        TargetTether.getInstance().startPinDrop((el) => {
          if (typeof AardvarkInlineDictation !== 'undefined') AardvarkInlineDictation.toggle({ targetEl: el });
        });
      } else if (typeof AardvarkInlineDictation !== 'undefined') {
        AardvarkInlineDictation.toggle();
      }
    },
    args: [mode]
  });
  return { ok: true };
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

  const [verCheck] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: () => (typeof SiteBridge !== 'undefined' && SiteBridge.VERSION) ? SiteBridge.VERSION : null
  });

  if (verCheck?.result !== '2.0.0') {
    const [tetherCheck] = await chrome.scripting.executeScript({
      target: { tabId: target.id },
      func: () => typeof TargetTether !== 'undefined'
    });
    const filesToInject = tetherCheck?.result ? ['features/SiteBridge.js'] : ['features/TargetTether.js', 'features/SiteBridge.js'];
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