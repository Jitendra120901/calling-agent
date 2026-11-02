async function api(path, options) {
  const res = await fetch(path, {
    headers: options && options.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...options,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = Array.isArray(body?.message) ? body.message.join(', ') : (body?.message || res.statusText);
    throw new Error(message);
  }
  return body;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function showError(message) {
  const banner = document.getElementById('errorBanner');
  if (!banner) return;
  banner.textContent = message;
  banner.className = 'error-banner';
  banner.style.display = 'block';
  clearTimeout(banner._timer);
  banner._timer = setTimeout(() => { banner.style.display = 'none'; }, 6000);
}

function showSuccess(message) {
  const banner = document.getElementById('errorBanner');
  if (!banner) return;
  banner.textContent = message;
  banner.className = 'success-banner';
  banner.style.display = 'block';
  clearTimeout(banner._timer);
  banner._timer = setTimeout(() => { banner.style.display = 'none'; }, 6000);
}

function formatTurnTime(secs) {
  if (typeof secs !== 'number' || !Number.isFinite(secs)) return '';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function renderTranscript(transcript) {
  if (!Array.isArray(transcript) || !transcript.length) return '<div class="muted">No transcript available.</div>';
  return transcript
    .filter((turn) => turn.message)
    .map((turn) => {
      const time = formatTurnTime(turn.time_in_call_secs);
      return `<div class="bubble ${turn.role}">
        <span class="who">${escapeHtml(turn.role)}${time ? ` · ${time}` : ''}</span>
        ${escapeHtml(turn.message)}
      </div>`;
    })
    .join('');
}

function callHasDetail(call) {
  return Boolean(call.summary || (Array.isArray(call.transcript) && call.transcript.length) || call.errorMessage);
}

function dataCollectionValue(call, key) {
  const entry = call.analysis?.data_collection_results?.[key];
  return entry && entry.value !== '' && entry.value != null ? entry.value : null;
}

function getSentiment(call) {
  const label = call.analysis?.sentiment_analysis?.overall_label;
  if (!label) return null;
  const cls = label === 'positive' ? 'completed' : label === 'negative' ? 'failed' : 'queued';
  return { label, cls };
}

function sentimentBadgeHtml(call) {
  const sentiment = getSentiment(call);
  return sentiment ? `<span class="badge ${sentiment.cls}">${escapeHtml(sentiment.label)}</span>` : '';
}

function getCallTopic(call) {
  return dataCollectionValue(call, 'call_topic');
}

const DATA_FIELD_LABELS = {
  customer_name: 'Name',
  lab_name: 'Lab',
  area: 'Area',
  current_software: 'Current Software',
  callback_phone: 'Callback Phone',
  customer_email: 'Email',
};

function renderDataChips(call) {
  const chips = Object.entries(DATA_FIELD_LABELS)
    .map(([key, label]) => {
      const value = dataCollectionValue(call, key);
      return value ? `<span class="stat-chip">${escapeHtml(label)}: ${escapeHtml(value)}</span>` : null;
    })
    .filter(Boolean);
  const wantsDemo = dataCollectionValue(call, 'wants_demo');
  if (wantsDemo === true) chips.unshift('<span class="stat-chip stat-chip-highlight">✓ Wants demo</span>');
  return chips.join('');
}

const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>';
const ICON_CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

function formatDuration(secs) {
  if (typeof secs !== 'number') return null;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60).toString().padStart(2, '0');
  return `${m}:${s} min`;
}

function ensureCallModalMounted() {
  if (document.getElementById('callModalOverlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'callModalOverlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-box" role="dialog" aria-modal="true">
      <div class="modal-header">
        <div class="modal-header-text">
          <div class="modal-title-row">
            <span class="modal-title" id="callModalTitle"></span>
            <span id="callModalStatusBadge"></span>
          </div>
          <div class="call-meta-row" id="callModalMeta"></div>
        </div>
        <button type="button" class="modal-close" id="callModalClose" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body" id="callModalBody"></div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => closeCallModal();
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.getElementById('callModalClose').addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
}

function closeCallModal() {
  const overlay = document.getElementById('callModalOverlay');
  if (overlay) overlay.classList.remove('open');
  document.body.style.overflow = '';
}

function openCallModal(call) {
  ensureCallModalMounted();

  const meta = [
    call.durationSeconds != null ? `${ICON_CLOCK}<span>${formatDuration(call.durationSeconds)}</span>` : null,
    call.callSuccessful === true
      ? `${ICON_CHECK}<span>Successful</span>`
      : call.callSuccessful === false
        ? `${ICON_CROSS}<span>Unsuccessful</span>`
        : null,
  ].filter(Boolean);

  const topic = getCallTopic(call);
  const dataChips = renderDataChips(call);

  document.getElementById('callModalTitle').textContent = call.contact?.phoneNumber || call.contactId;
  document.getElementById('callModalStatusBadge').innerHTML =
    `<span class="badge ${call.status}">${escapeHtml(call.status)}</span>${sentimentBadgeHtml(call)}`;
  document.getElementById('callModalMeta').innerHTML = meta.map((m) => `<span class="meta-item">${m}</span>`).join('');
  document.getElementById('callModalBody').innerHTML = `
    ${topic ? `<div class="call-topic-tag">${escapeHtml(topic)}</div>` : ''}
    ${call.errorMessage ? `<div class="call-summary" style="background:var(--danger-bg);color:var(--danger-text)">${escapeHtml(call.errorMessage)}</div>` : ''}
    ${call.summary ? `<div class="call-summary">${escapeHtml(call.summary)}</div>` : ''}
    ${dataChips ? `<div class="stat-chip-row" style="margin-bottom:16px">${dataChips}</div>` : ''}
    ${Array.isArray(call.transcript) && call.transcript.length ? `
      <div class="transcript-heading">${ICON_CHAT}<span>Conversation</span></div>
      <div class="transcript">${renderTranscript(call.transcript)}</div>
    ` : ''}
    ${call.conversationId ? `<div class="conversation-id-tag" title="${escapeHtml(call.conversationId)}">ID: ${escapeHtml(call.conversationId)}</div>` : ''}
  `;

  document.getElementById('callModalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}
