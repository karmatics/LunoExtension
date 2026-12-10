document.addEventListener('DOMContentLoaded', () => {
  const st = document.getElementById('status');
  const run = (action, okMsg) => {
    st.textContent = 'Working…';
    chrome.runtime.sendMessage({ action }, (res) => {
      if (chrome.runtime.lastError) {
        st.textContent = '❌ ' + chrome.runtime.lastError.message;
        return;
      }
      if (res?.ok) {
        st.textContent = okMsg(res);
        if (action !== 'scrapeActiveSite') setTimeout(() => window.close(), 220);
      } else {
        st.textContent = '❌ ' + (res?.error || 'Failed');
      }
    });
  };

  document.getElementById('btn-dictate').onclick = () => run('injectDictationHere', () => '✓ Dictation active');
  document.getElementById('btn-pin').onclick = () => run('startTargetPin', () => '🎯 Click any field on page');
  document.getElementById('btn-scrape').onclick = () => run('scrapeActiveSite', (r) => {
    const n = r.data?.editables?.length ?? 0;
    return `✓ Copied blueprint (${n} fields)`;
  });
});