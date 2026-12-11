async function api(path, options) {
  const token = localStorage.getItem('authToken');
  const headers = options && options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(path, { ...options, headers: { ...headers, ...(options?.headers || {}) } });

  if (res.status === 401 && !path.startsWith('/auth/')) {
    localStorage.removeItem('authToken');
    localStorage.removeItem('authUser');
    window.location.href = '/login.html';
    return new Promise(() => {}); // halt further handling; navigation is in flight
  }

  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message = Array.isArray(body?.message) ? body.message.join(', ') : (body?.message || res.statusText);
    throw new Error(message);
  }
  return body;
}

// Call at the top of every protected dashboard page.
function requireAuth() {
  if (!localStorage.getItem('authToken')) {
    window.location.href = '/login.html';
  }
}

function currentUser() {
  try {
    return JSON.parse(localStorage.getItem('authUser') || 'null');
  } catch {
    return null;
  }
}

function logout() {
  localStorage.removeItem('authToken');
  localStorage.removeItem('authUser');
  window.location.href = '/login.html';
}

function initials(user) {
  const source = user?.name?.trim() || user?.email || '?';
  const parts = source.includes('@') ? [source[0]] : source.split(/\s+/).slice(0, 2).map((p) => p[0]);
  return parts.join('').toUpperCase();
}

function mountUserFooter() {
  const footer = document.querySelector('.sidebar-footer');
  if (!footer) return;
  const user = currentUser();
  const displayName = user?.name || (user?.email ? user.email.split('@')[0] : 'Account');
  footer.innerHTML = `
    <div class="profile-card">
      <div class="profile-avatar">${escapeHtml(initials(user))}</div>
      <div class="profile-info">
        <div class="profile-name">${escapeHtml(displayName)}</div>
        <div class="profile-email">${escapeHtml(user?.email || '')}</div>
      </div>
      <button type="button" class="profile-logout" id="logoutBtn" title="Log out" aria-label="Log out">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>
      </button>
    </div>
  `;
  document.getElementById('logoutBtn').addEventListener('click', logout);
}

const CONFIRM_ICONS = {
  warning: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  restart: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  stop: '<rect x="8" y="8" width="8" height="8" rx="1.5"/><circle cx="12" cy="12" r="10"/>',
  userX: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5"/><path d="m22 8-5 5"/>',
};

function ensureConfirmMounted() {
  if (document.getElementById('confirmOverlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'confirmOverlay';
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `
    <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmMessage">
      <div class="confirm-icon"><svg id="confirmIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></svg></div>
      <h3 class="confirm-title" id="confirmTitle"></h3>
      <div class="confirm-subject" id="confirmSubject"></div>
      <p class="confirm-message" id="confirmMessage"></p>
      <ul class="confirm-details" id="confirmDetails"></ul>
      <div class="confirm-disclaimer" id="confirmDisclaimer"></div>
      <div class="confirm-actions">
        <button type="button" class="secondary" id="confirmCancelBtn">Cancel</button>
        <button type="button" class="danger" id="confirmOkBtn">Confirm</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
}

// Returns a Promise<boolean> — true if the user confirmed, false if they cancelled/dismissed.
// Options: title, message, subject (highlighted name chip), details (array of
// "what will happen" bullets), disclaimer, icon ('warning' | 'stop' | 'userX'), confirmLabel.
function confirmAction({ title, message, subject, details, disclaimer, icon = 'warning', confirmLabel = 'Confirm' }) {
  ensureConfirmMounted();
  const overlay = document.getElementById('confirmOverlay');
  document.getElementById('confirmTitle').textContent = title;
  const messageEl = document.getElementById('confirmMessage');
  messageEl.textContent = message || '';
  messageEl.style.display = message ? 'block' : 'none';
  document.getElementById('confirmIcon').innerHTML = CONFIRM_ICONS[icon] || CONFIRM_ICONS.warning;
  const subjectEl = document.getElementById('confirmSubject');
  subjectEl.textContent = subject || '';
  subjectEl.style.display = subject ? 'inline-block' : 'none';
  const detailsEl = document.getElementById('confirmDetails');
  detailsEl.innerHTML = (details || []).map((d) => `<li>${escapeHtml(d)}</li>`).join('');
  detailsEl.style.display = details && details.length ? 'block' : 'none';
  const disclaimerEl = document.getElementById('confirmDisclaimer');
  disclaimerEl.textContent = disclaimer || '';
  disclaimerEl.style.display = disclaimer ? 'block' : 'none';
  const okBtn = document.getElementById('confirmOkBtn');
  const cancelBtn = document.getElementById('confirmCancelBtn');
  okBtn.textContent = confirmLabel;
  overlay.classList.add('open');
  // Default focus is the safe choice, so a stray Enter never confirms a destructive action.
  cancelBtn.focus();

  return new Promise((resolve) => {
    const cleanup = (result) => {
      overlay.classList.remove('open');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onOverlayClick);
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onOverlayClick = (e) => { if (e.target === overlay) cleanup(false); };
    const onKey = (e) => {
      if (e.key === 'Escape') return cleanup(false);
      if (e.key === 'Tab') {
        // Keep keyboard focus inside the dialog.
        e.preventDefault();
        (document.activeElement === cancelBtn ? okBtn : cancelBtn).focus();
      }
    };
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKey);
  });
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

function formatRelativeTime(dateString) {
  if (!dateString) return '';
  const diffMs = Date.now() - new Date(dateString).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateString).toLocaleDateString();
}

function feedInitial(name, phone) {
  const source = (name || '').trim() || (phone || '').replace(/\D/g, '');
  return escapeHtml((source[0] || '#').toUpperCase());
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

const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>';
const ICON_CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/></svg>';

function formatDuration(secs) {
  if (typeof secs !== 'number') return null;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60).toString().padStart(2, '0');
  return `${m}:${s} min`;
}

function ensureCallModalMounted() {
  if (document.getElementById('callPanel')) return;
  const panel = document.createElement('aside');
  panel.id = 'callPanel';
  panel.className = 'call-panel';
  panel.innerHTML = `
    <div class="call-panel-header">
      <div class="call-panel-header-text">
        <div class="modal-title-row">
          <span class="modal-title" id="callModalTitle"></span>
          <span id="callModalStatusBadge"></span>
        </div>
        <div class="call-meta-row" id="callModalMeta"></div>
      </div>
      <button type="button" class="modal-close" id="callModalClose" aria-label="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      </button>
    </div>
    <div class="call-panel-body" id="callModalBody"></div>`;
  document.querySelector('.main').appendChild(panel);

  document.getElementById('callModalClose').addEventListener('click', closeCallModal);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCallModal(); });
}

function closeCallModal() {
  const panel = document.getElementById('callPanel');
  if (panel) panel.classList.remove('open');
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
      <div class="transcript-heading">${ICON_CHAT}<span>Conversation</span>
        <button type="button" class="copy-chat-btn" id="copyChatBtn" title="Copy the whole conversation">${ICON_COPY}<span>Copy chat</span></button>
      </div>
      <div class="transcript">${renderTranscript(call.transcript)}</div>
    ` : ''}
    ${call.conversationId ? `<div class="conversation-id-tag" title="${escapeHtml(call.conversationId)}">ID: ${escapeHtml(call.conversationId)}</div>` : ''}
  `;

  const copyBtn = document.getElementById('copyChatBtn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const ok = await copyText(transcriptAsText(call));
      const label = copyBtn.querySelector('span');
      label.textContent = ok ? 'Copied ✓' : 'Copy failed';
      copyBtn.classList.toggle('copied', ok);
      setTimeout(() => {
        label.textContent = 'Copy chat';
        copyBtn.classList.remove('copied');
      }, 2000);
    });
  }

  document.getElementById('callPanel').classList.add('open');
}

// The whole conversation as plain text: one line per turn, with the time in the call.
function transcriptAsText(call) {
  const header = `Conversation with ${call.contact?.name ? call.contact.name + ' ' : ''}${call.contact?.phoneNumber || ''}`.trim();
  const lines = (call.transcript || [])
    .filter((turn) => turn.message)
    .map((turn) => {
      const who = turn.role === 'agent' ? 'Agent' : 'Customer';
      const time = formatTurnTime(turn.time_in_call_secs);
      return `${who}${time ? ` (${time})` : ''}: ${turn.message}`;
    });
  return [header, '', ...lines].join('\n');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API can be unavailable or blocked; fall back to a hidden textarea.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
