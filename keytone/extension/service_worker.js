// TUNE-NEW-02 — chuyển Key do content.js dò được về AUTO MENU AI (chỉ trên máy này, cổng 127.0.0.1:8765).
// Menu chưa mở / cổng bận thì bỏ qua, nhịp sau gửi lại.
const TUNE_ENDPOINT = 'http://127.0.0.1:8765/tune-key';

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'tune-key' || !sender.tab) return;
  if (!/^[A-Za-z0-9_-]{11}$/.test(message.video_id || '')) return;
  fetch(TUNE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ video_id: message.video_id, tone: message.tone || '', status: message.status || '' }),
    cache: 'no-store'
  }).catch(() => { /* Menu chưa chạy */ });
});
