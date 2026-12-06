// apps/photos/frontend/js/auth_compat.js
// Lightweight auth adapter replacing legacy /shared/ui/auth.js (which no longer exists).

export const MQnetAuth = {
  _user: null,

  init(opts = {}) {
    const u = this.getUser();
    this._user = u;
    if (opts && typeof opts.onAuthChange === 'function') {
      // Do not force login prompt for local/PC photo gallery browsing
      setTimeout(() => opts.onAuthChange(u), 0);
    }
  },

  getToken() {
    try {
      return (
        window.localStorage.getItem('bass_token') ||
        window.localStorage.getItem('mqnet_token') ||
        window.localStorage.getItem('rent3_token') ||
        ''
      );
    } catch (_) {
      return '';
    }
  },

  getAuthHeader() {
    const tk = this.getToken();
    return tk ? { Authorization: `Bearer ${tk}` } : {};
  },

  getUser() {
    try {
      const raw = window.localStorage.getItem('mqnet_user') || window.localStorage.getItem('bass_user');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id) return parsed;
      }
    } catch (_) {}
    return { id: 'pc_owner', name: '내 PC' };
  },

  renderBadge(elId) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = `<span style="font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:rgba(34,197,94,0.16);color:#86efac;border:1px solid rgba(34,197,94,0.35);">🖥️ 내 PC 사진</span>`;
  }
};
