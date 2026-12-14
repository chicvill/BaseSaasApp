// apps/photos/frontend/js/auth_compat.js
// Auth adapter & inline login modal for /photos/ (admin / lessor access).

export const MQnetAuth = {
  _user: null,

  init(opts = {}) {
    const u = this.getUser();
    this._user = u;
    if (opts && typeof opts.onAuthChange === 'function') {
      setTimeout(() => opts.onAuthChange(u), 0);
    }
  },

  getToken() {
    try {
      const direct = (
        window.localStorage.getItem('bass_token') ||
        window.localStorage.getItem('rent3_token') ||
        window.localStorage.getItem('mqnet_token') ||
        ''
      );
      if (direct) return direct;
      const r3 = window.localStorage.getItem('r3_session');
      if (r3) {
        const parsed = JSON.parse(r3);
        if (parsed && parsed.token) return String(parsed.token);
      }
    } catch (_) {}
    return '';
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
        if (parsed && (parsed.id || parsed.username)) return parsed;
      }
    } catch (_) {}
    return { id: 'pc_owner', name: '내 PC' };
  },

  logout() {
    try {
      ['bass_token', 'rent3_token', 'mqnet_token', 'r3_session'].forEach((k) => {
        window.localStorage.removeItem(k);
      });
    } catch (_) {}
    window.location.reload();
  },

  promptLogin(message = '사진 보관함을 보려면 관리자 또는 임대인 계정으로 로그인해 주세요.') {
    if (document.getElementById('photosLoginModal')) return;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const wrap = document.createElement('div');
    wrap.id = 'photosLoginModal';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.78);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;';
    wrap.innerHTML = `
      <form id="photosLoginForm" style="width:100%;max-width:380px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:18px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.45);font-family:inherit;">
        <div style="font-size:18px;font-weight:800;margin-bottom:6px;">🔐 관리자 · 임대인 로그인</div>
        <div style="font-size:13px;line-height:1.55;color:#cbd5e1;margin-bottom:14px;">${esc(message)}</div>
        <div id="photosLoginErr" style="display:none;margin-bottom:10px;padding:9px 11px;border-radius:10px;background:rgba(239,68,68,0.16);border:1px solid rgba(248,113,113,0.45);color:#fecaca;font-size:12.5px;"></div>
        <label style="display:block;font-size:12.5px;color:#94a3b8;margin-bottom:4px;">아이디</label>
        <input id="photosLoginId" autocomplete="username" placeholder="예: admin 또는 chic" required style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.32);background:#1e293b;color:#fff;font-size:14px;margin-bottom:10px;">
        <label style="display:block;font-size:12.5px;color:#94a3b8;margin-bottom:4px;">비밀번호</label>
        <input id="photosLoginPw" type="password" autocomplete="current-password" placeholder="비밀번호" required style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.32);background:#1e293b;color:#fff;font-size:14px;margin-bottom:14px;">
        <button id="photosLoginBtn" type="submit" style="width:100%;padding:11px 14px;border:0;border-radius:10px;background:#ef4444;color:#fff;font-size:14.5px;font-weight:800;cursor:pointer;">🔓 로그인하고 사진 보기</button>
        <div style="margin-top:12px;text-align:center;">
          <a href="/rent3/?login=1" style="font-size:12.5px;color:#93c5fd;text-decoration:none;">포털에서 로그인하기 →</a>
        </div>
      </form>`;
    document.body.appendChild(wrap);

    const form = wrap.querySelector('#photosLoginForm');
    const errEl = wrap.querySelector('#photosLoginErr');
    const btn = wrap.querySelector('#photosLoginBtn');
    const showErr = (txt) => {
      errEl.textContent = txt || '로그인에 실패했습니다.';
      errEl.style.display = 'block';
    };

    setTimeout(() => {
      const idEl = wrap.querySelector('#photosLoginId');
      if (idEl) idEl.focus();
    }, 30);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = (wrap.querySelector('#photosLoginId').value || '').trim();
      const password = wrap.querySelector('#photosLoginPw').value || '';
      errEl.style.display = 'none';
      btn.disabled = true;
      btn.textContent = '로그인 중…';

      const allowedRoles = new Set(['superadmin', 'admin', 'branch_admin', 'lessor']);
      let token = '';
      let userObj = null;
      let errMsg = '';

      try {
        const r3 = await fetch('/api/rent3/pool/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ login_mode: 'account', identifier, password, keep_logged_in: true }),
        });
        const d3 = await r3.json().catch(() => ({}));
        if (r3.ok && d3.token && allowedRoles.has(String(d3.role || '').toLowerCase())) {
          token = d3.token;
          userObj = d3.user || { username: identifier, role: d3.role };
        } else if (r3.ok && d3.mfa_required) {
          errMsg = '2단계 인증이 설정된 계정은 포털 로그인 화면에서 로그인해 주세요.';
        } else if (d3.message) {
          errMsg = d3.message;
        }
      } catch (_) {}

      if (!token && !errMsg.includes('2단계 인증')) {
        try {
          const rc = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ username: identifier, password }),
          });
          const dc = await rc.json().catch(() => ({}));
          if (rc.ok && dc.token && allowedRoles.has(String((dc.user && dc.user.role) || dc.role || '').toLowerCase())) {
            token = dc.token;
            userObj = dc.user || { username: identifier };
          } else if (dc.message || dc.detail) {
            errMsg = errMsg || String(dc.message || dc.detail);
          }
        } catch (_) {}
      }

      if (!token) {
        btn.disabled = false;
        btn.textContent = '🔓 로그인하고 사진 보기';
        showErr(errMsg || '관리자 또는 임대인 아이디·비밀번호를 확인해 주세요.');
        return;
      }

      try {
        window.localStorage.setItem('bass_token', token);
        window.localStorage.setItem('rent3_token', token);
        if (userObj) {
          window.localStorage.setItem('bass_user', JSON.stringify(userObj));
        }
      } catch (_) {}
      wrap.remove();
      window.location.reload();
    });
  },

  renderBadge(elId) {
    const el = document.getElementById(elId);
    if (!el) return;
    const hasTk = Boolean(this.getToken());
    el.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:rgba(34,197,94,0.16);color:#86efac;border:1px solid rgba(34,197,94,0.35);">🖥️ 내 PC 사진${hasTk ? ' <button type="button" id="photosLogoutChip" style="border:0;background:transparent;color:#fca5a5;cursor:pointer;font-size:11px;font-weight:800;padding:0 0 0 4px;">로그아웃</button>' : ''}</span>`;
    const lo = el.querySelector('#photosLogoutChip');
    if (lo) lo.addEventListener('click', () => this.logout());
  }
};
