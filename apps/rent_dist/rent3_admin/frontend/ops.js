/* apps/rent3_admin/frontend/ops.js — 운영 안전 · 백업 · 2단계 인증 · 계정·시험 도구 · Data Pool 탐색기 */
(function () {
  "use strict";
  const A = window.R3A;
  const { APP_ID, elTabContent, fmtKb } = A;
  const S = A.state;

  function ensureBackupMenuStyle() {
    if (document.getElementById("r3BkMenuStyle")) return;
    const st = document.createElement("style");
    st.id = "r3BkMenuStyle";
    st.textContent = `
      .bk-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 4px;border-bottom:1px solid var(--border)}
      .bk-row:last-child{border-bottom:0}
      .bk-row__meta{min-width:0;flex:1 1 auto}
      .bk-row__name{display:block;font-size:13.5px;font-weight:700;word-break:break-all;color:#0f172a}
      .bk-more{flex:none;width:44px;height:44px;border-radius:10px;border:1px solid var(--border);background:#fff;color:#0f172a;font-size:20px;font-weight:900;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
      .bk-more:hover,.bk-more[aria-expanded="true"]{background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}
      .bk-ctx-backdrop{position:fixed;inset:0;z-index:1190;background:rgba(15,23,42,.14)}
      .bk-ctx-menu{position:fixed;z-index:1200;min-width:236px;max-width:min(300px,calc(100vw - 20px));background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 14px 36px rgba(15,23,42,.24);padding:6px}
      .bk-ctx-head{padding:7px 10px 8px;border-bottom:1px solid #e2e8f0;margin-bottom:4px;font-size:12.5px;font-weight:800;color:#334155;word-break:break-all}
      .bk-ctx-item{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:8px 10px;border:0;border-radius:10px;background:transparent;color:#0f172a;font-size:14px;font-weight:600;text-align:left;cursor:pointer}
      .bk-ctx-item:hover,.bk-ctx-item:active{background:#eff6ff;color:#1d4ed8}
      .bk-ctx-sep{height:1px;background:#e2e8f0;margin:4px 6px}
      .bk-ctx-item--danger{color:#b91c1c}
      .bk-ctx-item--danger:hover,.bk-ctx-item--danger:active{background:#fef2f2;color:#991b1b}
    `;
    document.head.appendChild(st);
  }

  function closeBackupMenu() {
    const bd = document.getElementById("bkCtxBackdrop");
    if (bd) bd.remove();
    const mn = document.getElementById("bkCtxMenu");
    if (mn) mn.remove();
    document.querySelectorAll(".bk-more[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
  }

  function formatDownloadBackupName(serverName) {
    const m = /^rent3_pool_(\d{8})_(\d{2})(\d{2})\d{2}\.tar\.gz$/.exec(String(serverName || ""));
    if (m) return `rent3_backup_${m[1]}_${m[2]}-${m[3]}.tar.gz`;
    const now = new Date();
    const pad = (v) => String(v).padStart(2, "0");
    const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const hm = `${pad(now.getHours())}-${pad(now.getMinutes())}`;
    return `rent3_backup_${ymd}_${hm}.tar.gz`;
  }

  function formatCollectionSummary(cols) {
    const map = { buildings: "건물", rooms: "호실", contracts: "계약", payments: "납부", users: "계정" };
    return Object.keys(map)
      .filter((k) => cols && cols[k] != null)
      .map((k) => `${map[k]} ${cols[k]}건`)
      .join(" · ");
  }

  function triggerBlobDownload(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function downloadBackup(name) {
    const r = await fetch(`/api/rent3_admin/backups/${encodeURIComponent(name)}/download`, { headers: { Authorization: `Bearer ${Bass.token()}` } });
    if (!r.ok) { Bass.updateAppAlert("error", "내려받지 못했습니다."); return; }
    triggerBlobDownload(await r.blob(), formatDownloadBackupName(name));
  }

  function bindAntiAutofillPw(root, inputId, toggleId) {
    const inp = root.querySelector(`#${inputId}`);
    if (!inp) return;
    inp.value = "";
    inp.style.webkitTextSecurity = "disc";
    const tgl = root.querySelector(`#${toggleId}`);
    if (tgl) {
      tgl.addEventListener("click", () => {
        const masked = inp.style.webkitTextSecurity !== "none";
        inp.style.webkitTextSecurity = masked ? "none" : "disc";
        tgl.textContent = masked ? "숨김" : "보기";
        inp.focus();
      });
    }
  }

  function showBackupResult(ok, title, detailHtml, actionName, bkMeta) {
    const host = document.getElementById("bkActionResult");
    if (!host) return;
    const actBtn = ok && actionName
      ? `<button id="btnBkResMore" type="button" class="bk-more" aria-haspopup="menu" aria-expanded="false" aria-label="${Bass.escapeHtml(actionName)} 작업 메뉴">⋯</button>`
      : "";
    host.innerHTML = ok
      ? `<div style="margin:8px 0;padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:13px;line-height:1.6;display:flex;align-items:center;justify-content:space-between;gap:10px;"><div style="min-width:0;"><strong>✅ ${Bass.escapeHtml(title)}</strong>${detailHtml ? `<div style="margin-top:4px;">${detailHtml}</div>` : ""}</div>${actBtn}</div>`
      : `<div style="margin:8px 0;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;font-size:13px;line-height:1.6;"><strong>❌ ${Bass.escapeHtml(title)}</strong>${detailHtml ? `<div style="margin-top:4px;">${detailHtml}</div>` : ""}</div>`;
    const btn = host.querySelector("#btnBkResMore");
    if (btn && actionName) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openBackupMenu(btn, actionName, bkMeta);
      });
    }
  }

  function openRestoreCoolifyModal(name, bkMeta) {
    const E = Bass.escapeHtml;
    const isLocal = Boolean(bkMeta && bkMeta.is_local);
    if (!isLocal) {
      // 이미 Coolify 운영 서버에 접속 중: 서버 내부 백업으로 즉시 안전 복원
      const body = R3.openModal("☁️ 복원 - Coolify 서버", `
        <div style="font-size:13.5px;line-height:1.65;color:#1e293b;">
          <div style="padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;margin-bottom:10px;">
            <strong>대상 서버:</strong> Coolify 운영 서버 (<code>${E(window.location.host)}</code>)<br>
            <strong>복원 백업:</strong> <code>${E(name)}</code><br>
            복원 직전 현재 운영 데이터는 서버에 <strong>자동 안전 백업</strong>됩니다.
          </div>
          <label for="bkCoolYes" style="display:block;font-weight:700;font-size:13px;margin-bottom:4px;">계속하려면 대문자 <code>YES</code>를 입력하세요</label>
          <input id="bkCoolYes" class="bass-input" placeholder="YES" autocomplete="off" style="width:100%;min-height:44px;">
          <div id="bkModalMsg" style="margin-top:8px;font-size:13px;color:var(--err);"></div>
          <div class="bass-row" style="gap:8px;margin-top:12px;">
            <button id="btnExecCoolRestore" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">☁️ Coolify 서버에 복원</button>
            <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
          </div>
        </div>`);
      body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
      body.querySelector("#btnExecCoolRestore").addEventListener("click", function () {
        const msg = body.querySelector("#bkModalMsg");
        if (body.querySelector("#bkCoolYes").value.trim() !== "YES") {
          msg.textContent = "확인을 위해 대문자 YES 를 입력해 주세요.";
          return;
        }
        msg.textContent = "";
        Bass.withLock(this, async () => {
          const r = await Bass.api(APP_ID, `/backups/${encodeURIComponent(name)}/restore`, { method: "POST", body: { confirm: true } });
          R3.closeModal();
          const summary = formatCollectionSummary(r.collections);
          Bass.updateAppAlert("success", r.message, summary);
          if (A.refresh) await A.refresh();
          else await renderOpsTab();
          showBackupResult(true, "Coolify 서버 복원 완료", `${E(summary)}${r.pre_backup ? `<br>직전 안전 백업: <code>${E(r.pre_backup)}</code>` : ""}`);
        }, "Coolify 복원 중... ⏳");
      });
      return;
    }

    // 로컬 Test 서버(8080)에 접속 중: 2_Coolify에_복원.bat 와 동일하게 원격 Coolify 서버로 인증 업로드 복원
    let pendingMfaTicket = "";
    const defUrl = (bkMeta && bkMeta.default_coolify_url) || "https://saas.34.31.10.12.sslip.io";
    const defId = (bkMeta && bkMeta.default_coolify_admin_id) || "admin";
    const hasSavedPw = Boolean(bkMeta && bkMeta.has_saved_coolify_pw);
    const hasBackupKey = Boolean(bkMeta && bkMeta.has_saved_backup_key);
    const body = R3.openModal("☁️ 복원 - Coolify 서버", `
      <div style="font-size:13.5px;line-height:1.6;color:#1e293b;">
        <div style="padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;margin-bottom:10px;">
          선택한 백업(<code>${E(name)}</code>)을 원격 <strong>Coolify 운영 서버</strong>에 전송해 복원합니다.<br>
          복원 직전 Coolify 서버에 자동 안전 백업이 먼저 생성됩니다.
        </div>
        <div style="display:grid;gap:8px;">
          <div>
            <label for="bkCoolUrl" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">Coolify 서버 주소</label>
            <input id="bkCoolUrl" class="bass-input" value="${E(defUrl)}" style="width:100%;min-height:44px;">
          </div>
          ${hasBackupKey
            ? `<div style="padding:8px 10px;border-radius:8px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-size:12.5px;font-weight:700;">🔑 전용 백업 키(<code>RENT3_BACKUP_KEY</code>)로 자동 인증합니다.</div>`
            : `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div>
                  <label for="bkCoolId" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">관리인 아이디</label>
                  <input id="bkCoolId" class="bass-input" value="${E(defId)}" style="width:100%;min-height:44px;">
                </div>
                <div>
                  <label for="bkCoolPw" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">관리인 비밀번호</label>
                  <div style="display:flex;gap:4px;">
                    <input id="bkCoolPw" name="r3_cool_sec" class="bass-input" type="text" autocomplete="off" spellcheck="false" placeholder="${hasSavedPw ? "coolify.env 설정 사용(비워두면 자동)" : "비밀번호 직접 입력"}" style="flex:1;min-width:0;min-height:44px;-webkit-text-security:disc;">
                    <button id="btnToggleCoolPw" class="bass-btn" type="button" style="min-width:52px;min-height:44px;padding:0 10px;font-size:12.5px;">보기</button>
                  </div>
                </div>
              </div>`}
          <div id="bkCoolMfaWrap" style="display:none;">
            <label for="bkCoolMfa" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;color:#1d4ed8;">🔐 Coolify 2단계 인증(OTP) 6자리 코드</label>
            <input id="bkCoolMfa" class="bass-input" inputmode="numeric" placeholder="인증 앱 6자리 숫자" style="width:100%;min-height:44px;">
          </div>
          <div>
            <label for="bkCoolYes" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">운영 서버 교체 확인 (대문자 <code>YES</code> 입력)</label>
            <input id="bkCoolYes" class="bass-input" placeholder="YES" autocomplete="off" style="width:100%;min-height:44px;">
          </div>
        </div>
        <div id="bkModalMsg" style="margin-top:8px;font-size:13px;color:var(--err);"></div>
        <div class="bass-row" style="gap:8px;margin-top:12px;">
          <button id="btnExecCoolPush" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">☁️ Coolify 서버에 복원</button>
          <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
        </div>
      </div>`);
    bindAntiAutofillPw(body, "bkCoolPw", "btnToggleCoolPw");
    body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
    body.querySelector("#btnExecCoolPush").addEventListener("click", function () {
      const msg = body.querySelector("#bkModalMsg");
      if (body.querySelector("#bkCoolYes").value.trim() !== "YES") {
        msg.textContent = "확인을 위해 대문자 YES 를 입력해 주세요.";
        return;
      }
      msg.textContent = "";
      Bass.withLock(this, async () => {
        const idEl = body.querySelector("#bkCoolId");
        const pwEl = body.querySelector("#bkCoolPw");
        const payload = {
          confirm: true,
          target_url: body.querySelector("#bkCoolUrl").value.trim(),
          admin_id: idEl ? idEl.value.trim() : "",
          password: pwEl ? pwEl.value : "",
          mfa_ticket: pendingMfaTicket,
          mfa_code: pendingMfaTicket ? body.querySelector("#bkCoolMfa").value.trim() : "",
        };
        const r = await Bass.api(APP_ID, `/backups/${encodeURIComponent(name)}/restore-coolify`, { method: "POST", body: payload });
        if (r.mfa_required && r.mfa_ticket) {
          pendingMfaTicket = r.mfa_ticket;
          body.querySelector("#bkCoolMfaWrap").style.display = "block";
          msg.style.color = "#1d4ed8";
          msg.textContent = r.message || "2단계 인증 코드를 입력한 뒤 다시 눌러 주세요.";
          body.querySelector("#bkCoolMfa").focus();
          return;
        }
        R3.closeModal();
        const summary = formatCollectionSummary(r.collections);
        Bass.updateAppAlert("success", r.message || "Coolify 서버에 복원했습니다.", summary);
        showBackupResult(
          true,
          `Coolify 서버(${r.target_url || payload.target_url}) 복원 완료`,
          `${E(summary)}${r.pre_backup ? `<br>Coolify 직전 안전 백업: <code>${E(r.pre_backup)}</code>` : ""}`
        );
      }, "Coolify 전송 · 복원 중... ⏳");
    });
  }

  function openRestoreTestModal(name, bkMeta) {
    const E = Bass.escapeHtml;
    const isLocal = Boolean(bkMeta && bkMeta.is_local);
    if (isLocal) {
      // 이미 Test용 서버(로컬 8080)에 접속 중: 새 백업을 덧붙이지 않고 선택한 백업으로 바로 되돌린다(필요 시 직전 백업 옵션 선택 가능)
      const body = R3.openModal("🧪 복원 - Test용 서버 (로컬 8080)", `
        <div style="font-size:13.5px;line-height:1.65;color:#1e293b;">
          <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;margin-bottom:10px;">
            <strong>대상 서버:</strong> Test용 서버 (<code>${E(window.location.host)}</code>)<br>
            <strong>복원 백업:</strong> <code>${E(name)}</code><br>
            선택한 백업 시점으로 로컬 8080 데이터를 바로 되돌립니다(새 백업 파일을 만들지 않습니다).
          </div>
          <label style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px;color:#334155;margin-bottom:8px;">
            <input id="bkTestPreSave" type="checkbox">
            <span>복원 전 현재 상태도 새 백업 파일로 남기기 (선택)</span>
          </label>
          <div class="bass-row" style="gap:8px;">
            <button id="btnExecTestRestore" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">🧪 Test용 서버에 바로 복원</button>
            <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
          </div>
        </div>`);
      body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
      body.querySelector("#btnExecTestRestore").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const wantPre = Boolean(body.querySelector("#bkTestPreSave") && body.querySelector("#bkTestPreSave").checked);
          const r = await Bass.api(APP_ID, `/backups/${encodeURIComponent(name)}/restore`, {
            method: "POST",
            body: { confirm: true, create_pre_backup: wantPre },
          });
          R3.closeModal();
          const summary = formatCollectionSummary(r.collections);
          Bass.updateAppAlert("success", r.message, summary);
          if (A.refresh) await A.refresh();
          else await renderOpsTab();
          showBackupResult(
            true,
            `Test용 서버(로컬 8080) 복원 완료 · ${name}`,
            `Pool v${E(r.total_revision || "")} · ${E(summary)}${r.pre_backup ? `<br>직전 안전 백업: <code>${E(r.pre_backup)}</code>` : ""}`
          );
        }, "로컬 8080 복원 중... ⏳");
      });
      return;
    }

    // Coolify 운영 서버에 접속 중: 실행 중인 로컬 8080 서버로 직접 전송 복원 (꺼져 있으면 Downloads에 자동 저장 + .bat 안내)
    const defTestUrl = (bkMeta && bkMeta.local_test_url) || "http://localhost:8080";
    const body = R3.openModal("🧪 복원 - Test용 서버 (로컬 8080)", `
      <div style="font-size:13.5px;line-height:1.6;color:#1e293b;">
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;margin-bottom:10px;">
          선택한 백업(<code>${E(name)}</code>)을 내 PC의 <strong>로컬 8080 Test 서버</strong>로 바로 복원합니다.<br>
          로컬 8080 서버가 꺼져 있으면 <code>Downloads</code> 폴더에 자동 저장합니다.
        </div>
        <div style="display:grid;gap:8px;">
          <div>
            <label for="bkTestUrl" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">Test 서버 주소</label>
            <input id="bkTestUrl" class="bass-input" value="${E(defTestUrl)}" style="width:100%;min-height:44px;">
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label for="bkTestId" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">로컬 관리인 아이디</label>
              <input id="bkTestId" class="bass-input" value="admin" style="width:100%;min-height:44px;">
            </div>
            <div>
              <label for="bkTestPw" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">로컬 관리인 비밀번호</label>
              <div style="display:flex;gap:4px;">
                <input id="bkTestPw" name="r3_test_sec" class="bass-input" type="text" autocomplete="off" spellcheck="false" value="" placeholder="관리인 비밀번호 직접 입력" style="flex:1;min-width:0;min-height:44px;-webkit-text-security:disc;">
                <button id="btnToggleTestPw" class="bass-btn" type="button" style="min-width:52px;min-height:44px;padding:0 10px;font-size:12.5px;">보기</button>
              </div>
            </div>
          </div>
        </div>
        <div id="bkModalMsg" style="margin-top:8px;font-size:13px;line-height:1.6;"></div>
        <div class="bass-row" style="gap:8px;margin-top:12px;">
          <button id="btnExecTestPush" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">🧪 로컬 8080에 복원</button>
          <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
        </div>
      </div>`);
    bindAntiAutofillPw(body, "bkTestPw", "btnToggleTestPw");
    body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
    body.querySelector("#btnExecTestPush").addEventListener("click", function () {
      const msg = body.querySelector("#bkModalMsg");
      msg.textContent = "";
      Bass.withLock(this, async () => {
        const testUrl = (body.querySelector("#bkTestUrl").value.trim() || defTestUrl).replace(/\/+$/, "");
        const uid = body.querySelector("#bkTestId").value.trim() || "admin";
        const pw = body.querySelector("#bkTestPw").value;
        const dlName = formatDownloadBackupName(name);

        const dlResp = await fetch(`/api/rent3_admin/backups/${encodeURIComponent(name)}/download`, {
          headers: { Authorization: `Bearer ${Bass.token()}` },
        });
        if (!dlResp.ok) throw new Bass.BassError({ level: "error", message: "백업 파일을 읽어오지 못했습니다." });
        const blob = await dlResp.blob();

        try {
          const loginResp = await fetch(`${testUrl}/api/rent3/pool/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ identifier: uid, password: pw, keep_logged_in: false }),
          });
          const loginData = await loginResp.json().catch(() => ({}));
          if (!loginResp.ok || !loginData.token) {
            throw new Error(loginData.message || `로컬 8080 로그인 실패 (HTTP ${loginResp.status})`);
          }
          const fd = new FormData();
          fd.append("confirm", "true");
          fd.append("file", blob, dlName);
          const upResp = await fetch(`${testUrl}/api/rent3_admin/backups/restore`, {
            method: "POST",
            headers: { Authorization: `Bearer ${loginData.token}` },
            body: fd,
          });
          const upData = await upResp.json().catch(() => ({}));
          if (!upResp.ok || upData.success === false) {
            throw new Error(upData.message || `로컬 8080 복원 실패 (HTTP ${upResp.status})`);
          }
          R3.closeModal();
          const summary = formatCollectionSummary(upData.collections);
          Bass.updateAppAlert("success", "Test용 서버(로컬 8080)에 복원을 완료했습니다.", summary);
          showBackupResult(
            true,
            "Test용 서버(로컬 8080) 복원 완료",
            `${E(summary)}<br><a href="${E(testUrl)}/rent3/" target="_blank" rel="noopener" style="font-weight:800;color:#1d4ed8;">🔗 로컬 8080 열기 (${E(testUrl)}/rent3/) →</a>`
          );
        } catch (err) {
          // 로컬 8080이 꺼져 있거나 브라우저가 로컬 네트워크 접근을 차단한 경우: Downloads에 자동 저장 후 원클릭 안내
          triggerBlobDownload(blob, dlName);
          msg.innerHTML = `<div style="padding:8px 10px;border-radius:8px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;">
            <strong>로컬 8080에 바로 연결되지 않아 <code>Downloads</code>에 저장했습니다.</strong><br>
            파일명: <code>${E(dlName)}</code><br>
            PC에서 <code>3_로컬8080에_복원.bat</code>을 더블클릭하고 <code>Enter</code>를 누르면 방금 저장된 백업으로 8080 서버가 복원·실행됩니다.
            <div style="font-size:12px;opacity:.85;margin-top:4px;">(원인: ${E((err && err.message) || "로컬 8080 서버 미실행")})</div>
          </div>`;
        }
      }, "로컬 8080 전송 · 복원 중... ⏳");
    });
  }

  function openBackupMenu(btn, name, bkMeta) {
    closeBackupMenu();
    ensureBackupMenuStyle();
    btn.setAttribute("aria-expanded", "true");

    const bd = document.createElement("div");
    bd.id = "bkCtxBackdrop";
    bd.className = "bk-ctx-backdrop";
    bd.addEventListener("click", closeBackupMenu);

    const mn = document.createElement("div");
    mn.id = "bkCtxMenu";
    mn.className = "bk-ctx-menu";
    mn.setAttribute("role", "menu");
    mn.innerHTML = `
      <div class="bk-ctx-head">📦 ${Bass.escapeHtml(name)}</div>
      <button type="button" class="bk-ctx-item" role="menuitem" data-bk-act="restore-coolify">☁️ 복원 - Coolify 서버</button>
      <button type="button" class="bk-ctx-item" role="menuitem" data-bk-act="restore-test">🧪 복원 - Test용 서버 (로컬 8080)</button>
      <button type="button" class="bk-ctx-item" role="menuitem" data-bk-act="download">⬇️ PC로 내려받기</button>
      <div class="bk-ctx-sep"></div>
      <button type="button" class="bk-ctx-item bk-ctx-item--danger" role="menuitem" data-bk-act="delete">🗑️ 삭제</button>
    `;
    document.body.append(bd, mn);

    const rect = btn.getBoundingClientRect();
    const mw = mn.offsetWidth || 250;
    const mh = mn.offsetHeight || 230;
    const left = Math.max(10, Math.min(rect.right - mw, window.innerWidth - mw - 10));
    const top = rect.bottom + mh + 8 <= window.innerHeight ? rect.bottom + 4 : Math.max(10, rect.top - mh - 4);
    mn.style.left = `${left}px`;
    mn.style.top = `${top}px`;

    const onKey = (ev) => {
      if (ev.key === "Escape") {
        closeBackupMenu();
        document.removeEventListener("keydown", onKey);
      }
    };
    document.addEventListener("keydown", onKey);

    mn.addEventListener("click", (ev) => {
      const item = ev.target.closest("[data-bk-act]");
      if (!item) return;
      const act = item.dataset.bkAct;
      closeBackupMenu();
      document.removeEventListener("keydown", onKey);
      if (act === "restore-coolify") {
        openRestoreCoolifyModal(name, bkMeta);
      } else if (act === "restore-test") {
        openRestoreTestModal(name, bkMeta);
      } else if (act === "download") {
        downloadBackup(name);
      } else if (act === "delete") {
        if (!window.confirm(`백업 파일(${name})을 삭제할까요?\n삭제 후에는 되돌릴 수 없습니다.`)) return;
        Bass.api(APP_ID, `/backups/${encodeURIComponent(name)}/delete`, { method: "POST", body: {} })
          .then(async (r) => {
            Bass.updateAppAlert("success", r.message || "백업을 삭제했습니다.");
            await renderOpsTab();
          })
          .catch((err) => {
            if (err && (err.status === 404 || err.status === 405)) {
              Bass.updateAppAlert(
                "warning",
                "서버에 새 백업 삭제·복원 API가 아직 반영되지 않았습니다.",
                "로컬 8080 서버 창에서 Ctrl+C로 종료 후 다시 실행해 주세요. (Coolify 서버는 푸시 후 재배포 필요)"
              );
              return;
            }
            Bass.showError(err);
          });
      }
    });
  }

  async function loadMfa() {
    const E = Bass.escapeHtml;
    const box = document.getElementById("mfaBody");
    if (!box) return;
    let st;
    try { st = await Bass.api(APP_ID, "/mfa/status"); } catch (e) { box.innerHTML = `<span class="bass-muted">${E(e.message || "")}</span>`; return; }
    if (st.enabled) {
      box.innerHTML = `<div style="font-size:13.5px;line-height:1.8;">🟢 <strong>켜짐</strong> (${E(String(st.enabled_at || "").slice(0, 10))}) · 남은 복구 코드 ${st.recovery_left}개${st.this_session_verified ? "" : " · ⚠️ 이 로그인은 2단계 인증을 거치지 않았습니다(다시 로그인하세요)"}</div>
        <div class="bass-row" style="gap:8px;margin-top:8px;flex-wrap:wrap;"><input id="mfaOffCode" class="bass-input" inputmode="numeric" placeholder="인증 앱 6자리 또는 복구 코드" style="max-width:240px;min-height:44px;"><button id="mfaOff" class="bass-btn" type="button" style="min-height:44px;">끄기</button></div>`;
      document.getElementById("mfaOff").addEventListener("click", function () {
        if (!window.confirm("2단계 인증을 끄면 비밀번호만으로 로그인됩니다. 끌까요?")) return;
        Bass.withLock(this, async () => {
          const r = await Bass.api(APP_ID, "/mfa/disable", { method: "POST", body: { code: document.getElementById("mfaOffCode").value } });
          Bass.updateAppAlert("success", r.message);
          await loadMfa();
        });
      });
    } else {
      box.innerHTML = `<div style="font-size:13.5px;">⚪ <strong>꺼짐</strong>${st.pending ? " (설정하던 중)" : ""}</div><button id="mfaStart" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;margin-top:8px;">🔐 설정 시작</button><div id="mfaSetup" style="margin-top:10px;"></div>`;
      document.getElementById("mfaStart").addEventListener("click", function () {
        Bass.withLock(this, async () => {
          const r = await Bass.api(APP_ID, "/mfa/enroll/start", { method: "POST", body: {} });
          const setupEl = document.getElementById("mfaSetup");
          setupEl.innerHTML = `<ol style="margin:0 0 8px 18px;padding:0;font-size:13px;line-height:1.8;"><li>폰에서 인증 앱을 열고 <strong>QR을 스캔</strong>하거나 <strong>키를 직접 입력</strong>합니다.</li><li>앱에 나온 6자리 숫자를 아래에 입력하고 [확인하고 켜기]를 누릅니다.</li></ol>
            <div id="mfaQr" style="background:#fff;padding:8px;display:inline-block;border-radius:8px;"></div>
            <div style="margin:6px 0;font-size:12.5px;">키: <code style="user-select:all;word-break:break-all;">${E(r.secret)}</code></div>
            <div class="bass-row" style="gap:8px;flex-wrap:wrap;"><input id="mfaCode" class="bass-input" inputmode="numeric" maxlength="8" placeholder="6자리 숫자" style="max-width:160px;min-height:44px;"><button id="mfaOn" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">확인하고 켜기</button></div>`;
          try { if (window.QRCode) new window.QRCode(document.getElementById("mfaQr"), { text: r.otpauth_uri, width: 180, height: 180 }); } catch (_) { document.getElementById("mfaQr").remove(); }
          document.getElementById("mfaOn").addEventListener("click", function () {
            Bass.withLock(this, async () => {
              const c = await Bass.api(APP_ID, "/mfa/enroll/confirm", { method: "POST", body: { code: document.getElementById("mfaCode").value } });
              if (c.token) Bass.setToken(c.token);              // 지금 세션이 끊기지 않게 2단계를 마친 토큰으로 교체
              setupEl.innerHTML = `<div style="border:2px solid var(--warn);border-radius:10px;padding:10px;"><strong>🔑 복구 코드 (지금 한 번만 보입니다 — 안전한 곳에 보관)</strong><div style="font-family:monospace;font-size:15px;line-height:1.9;margin:6px 0;user-select:all;">${c.recovery_codes.map(E).join("<br>")}</div>
                <button id="mfaCopy" class="bass-btn bass-btn--sm" type="button" style="min-height:44px;">📋 복사</button></div>`;
              document.getElementById("mfaCopy").addEventListener("click", () => { try { navigator.clipboard.writeText(c.recovery_codes.join("\n")); Bass.updateAppAlert("success", "복구 코드를 복사했습니다."); } catch (_) { Bass.updateAppAlert("warning", "복사하지 못했습니다. 직접 선택해 복사하세요."); } });
              Bass.updateAppAlert("success", c.message);
            });
          });
        });
      });
    }
  }

  function bindTestTools() {
    const ttRun = (apply) => async function () {
      Bass.withLock(this, async () => {
        const body = {
          branch: document.getElementById("ttBranch").value.trim(),
          room_no: document.getElementById("ttRoom").value.trim(),
          name: document.getElementById("ttName").value.trim(),
          phone: document.getElementById("ttPhone").value.trim(),
          apply,
          raise_limit: document.getElementById("ttRaise").checked,
        };
        if (apply && !window.confirm(`${body.room_no}호 ${body.name}님(0원 계약)을 등록합니다. 등록 전에 자동 백업합니다. 계속할까요?`)) return;
        const r = await Bass.api(APP_ID, "/accounts/test-tenant", { method: "POST", body });
        const color = r.status === "BLOCKED" ? "var(--warn)" : "var(--ok)";
        document.getElementById("ttResult").innerHTML = `<span style="color:${color};font-weight:800;">${{ DRY: "점검 결과", EXISTS: "이미 있음", BLOCKED: "멈춤", DONE: "등록 완료" }[r.status] || ""}</span><br>${Bass.escapeHtml(r.head || "")}<br>${Bass.escapeHtml(r.message)}${r.status === "DONE" ? "<br><strong>서버는 등록한 풀을 바로 사용합니다.</strong> 이제 포털 '연결 요청'에서 이 정보로 접수할 수 있습니다." : ""}`;
        if (r.status === "DONE") Bass.updateAppAlert("success", r.message);
      });
    };
    document.getElementById("btnTtCheck").addEventListener("click", ttRun(false));
    document.getElementById("btnTtApply").addEventListener("click", ttRun(true));

    const tiRun = (apply) => async function () {
      Bass.withLock(this, async () => {
        const body = {
          name: document.getElementById("tiName").value.trim(),
          phone: document.getElementById("tiPhone").value.trim(),
          apply,
          new_password: document.getElementById("tiPw").value.trim(),
        };
        if (apply && !window.confirm(`${body.name}님(${body.phone})을 처리합니다${body.new_password ? " — 본인인증 표시와 새 비밀번호 설정" : " — 시험용 본인인증 완료 표시"}. 처리 전에 자동 백업합니다. 계속할까요?`)) return;
        const r = await Bass.api(APP_ID, "/accounts/test-identity", { method: "POST", body });
        const color = r.status === "BLOCKED" ? "var(--warn)" : "var(--ok)";
        document.getElementById("tiResult").innerHTML = `<span style="color:${color};font-weight:800;">${{ DRY: "점검 결과", EXISTS: "이미 인증됨", BLOCKED: "멈춤", DONE: "처리 완료" }[r.status] || ""}</span><br>${Bass.escapeHtml(r.message)}`;
        if (r.status === "DONE") { document.getElementById("tiPw").value = ""; Bass.updateAppAlert("success", r.message); }
      });
    };
    document.getElementById("btnTiCheck").addEventListener("click", tiRun(false));
    document.getElementById("btnTiApply").addEventListener("click", tiRun(true));

    const tvRun = (apply) => async function () {
      Bass.withLock(this, async () => {
        const body = {
          branch: document.getElementById("tvBranch").value.trim(),
          room_no: document.getElementById("tvRoom").value.trim(),
          apply,
          deposit: Number(document.getElementById("tvDep").value || 0),
          monthly_rent: Number(document.getElementById("tvRent").value || 0),
        };
        if (apply && !window.confirm(`${body.room_no}호의 시험 임차인을 퇴실 처리하고 공실 매물로 공개합니다. 처리 전에 자동 백업합니다. 계속할까요?`)) return;
        const r = await Bass.api(APP_ID, "/accounts/test-vacate", { method: "POST", body });
        const color = r.status === "BLOCKED" ? "var(--warn)" : "var(--ok)";
        document.getElementById("tvResult").innerHTML = `<span style="color:${color};font-weight:800;">${{ DRY: "점검 결과", EXISTS: "이미 비어 있음", BLOCKED: "멈춤", DONE: "처리 완료" }[r.status] || ""}</span><br>${Bass.escapeHtml(r.message)}`;
        if (r.status === "DONE") Bass.updateAppAlert("success", r.message);
      });
    };
    document.getElementById("btnTvCheck").addEventListener("click", tvRun(false));
    document.getElementById("btnTvApply").addEventListener("click", tvRun(true));

    // ☰ '🧪 시험 계정 도구' 바로가기(?tab=ops&focus=testtools): 처음 한 번만 시험 계정 카드 위치로 내려간다
    if (!window.__r3FocusDone && new URLSearchParams(location.search).get("focus") === "testtools") {
      window.__r3FocusDone = true;
      const el = document.getElementById("ttCard");
      if (el) el.scrollIntoView({ block: "start" });
    }
  }

  function openUploadFileRestoreModal(bkMeta) {
    const E = Bass.escapeHtml;
    const isLocal = Boolean(bkMeta && bkMeta.is_local);
    const body = R3.openModal("🚑 깨어진 서버 데이터 복구 (외부 백업 파일)", `
      <div style="font-size:13.5px;line-height:1.6;color:#1e293b;">
        <div style="padding:10px 12px;border-radius:10px;background:${isLocal ? "#eff6ff" : "#fffbeb"};border:1px solid ${isLocal ? "#bfdbfe" : "#fcd34d"};color:${isLocal ? "#1e3a8a" : "#78350f"};margin-bottom:10px;">
          <strong>대상 서버:</strong> ${isLocal ? `🧪 Test용 서버 (${E(window.location.host)} · Coolify 원본 격리)` : `☁️ Coolify 운영 서버 (${E(window.location.host)})`}<br>
          서버 장애·초기화 등으로 내부 백업 목록이 깨졌을 때, PC(<code>Downloads</code>·USB 등)에 따로 보관해 둔 <code>.tar.gz</code> 파일로 <strong>서버를 끄지 않고 긴급 복구</strong>합니다.<br>
          <span style="font-size:12px;">※ 평소 Coolify ↔ PC 동기화는 아래 백업 목록의 <strong>[복원 - Test용 서버 / Coolify 서버]</strong> 버튼을 사용하세요.</span>
        </div>
        <div style="display:grid;gap:10px;">
          <div>
            <label for="bkUploadFile" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:4px;">백업 파일 선택 (<code>.tar.gz</code>)</label>
            <input id="bkUploadFile" type="file" accept=".tar.gz,.tgz,application/gzip" class="bass-input" style="width:100%;min-height:44px;padding:8px;">
          </div>
          ${isLocal
            ? `<label style="display:flex;align-items:center;gap:8px;min-height:40px;font-size:13px;color:#334155;">
                <input id="bkUpPreSave" type="checkbox">
                <span>복원 전 현재 상태도 새 백업 파일로 남기기 (선택)</span>
              </label>`
            : `<div>
                <label for="bkUpYes" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">운영 서버 교체 확인 (대문자 <code>YES</code> 입력 · 직전 자동 백업 생성)</label>
                <input id="bkUpYes" class="bass-input" placeholder="YES" autocomplete="off" style="width:100%;min-height:44px;">
              </div>`}
        </div>
        <div id="bkModalMsg" style="margin-top:8px;font-size:13px;color:var(--err);"></div>
        <div class="bass-row" style="gap:8px;margin-top:12px;">
          <button id="btnExecFileRestore" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">♻️ 서버 끄지 않고 바로 복원</button>
          <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
        </div>
      </div>`);
    body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
    body.querySelector("#btnExecFileRestore").addEventListener("click", function () {
      const msg = body.querySelector("#bkModalMsg");
      const fileInput = body.querySelector("#bkUploadFile");
      const file = fileInput && fileInput.files && fileInput.files[0];
      if (!file) {
        msg.textContent = "복원할 .tar.gz 백업 파일을 선택해 주세요.";
        return;
      }
      if (!/\.(tar\.gz|tgz)$/i.test(file.name)) {
        msg.textContent = "백업 파일은 .tar.gz 형식이어야 합니다.";
        return;
      }
      if (!isLocal) {
        const y = body.querySelector("#bkUpYes");
        if (!y || y.value.trim() !== "YES") {
          msg.textContent = "운영 서버 복원 확인을 위해 대문자 YES 를 입력해 주세요.";
          return;
        }
      }
      msg.textContent = "";
      Bass.withLock(this, async () => {
        const wantPre = isLocal
          ? Boolean(body.querySelector("#bkUpPreSave") && body.querySelector("#bkUpPreSave").checked)
          : true;
        const fd = new FormData();
        fd.append("confirm", "true");
        fd.append("create_pre_backup", wantPre ? "true" : "false");
        fd.append("file", file, file.name);
        const resp = await fetch("/api/rent3_admin/backups/restore", {
          method: "POST",
          headers: { Authorization: `Bearer ${Bass.token()}` },
          body: fd,
        });
        const r = await resp.json().catch(() => ({}));
        if (!resp.ok || r.success === false) {
          throw new Bass.BassError({
            level: "error",
            message: r.message || r.detail || `복원에 실패했습니다 (HTTP ${resp.status}).`,
            hint: r.hint || "",
            status: resp.status,
          });
        }
        R3.closeModal();
        const summary = formatCollectionSummary(r.collections);
        Bass.updateAppAlert("success", r.message || "복원을 완료했습니다.", summary);
        if (A.refresh) await A.refresh();
        else await renderOpsTab();
        showBackupResult(
          true,
          `PC 파일 복원 완료 · ${file.name}`,
          `Pool v${E(r.total_revision || "")} · ${E(summary)}${r.pre_backup ? `<br>직전 안전 백업: <code>${E(r.pre_backup)}</code>` : ""}`
        );
      }, "파일 검증 · 무중단 복원 중... ⏳");
    });
  }

  function openPullCoolifyBackupModal(bkMeta, preMfa) {
    const E = Bass.escapeHtml;
    let pendingMfaTicket = (preMfa && preMfa.mfa_ticket) || "";
    const defUrl = (bkMeta && bkMeta.default_coolify_url) || "https://saas.34.31.10.12.sslip.io";
    const defId = (bkMeta && bkMeta.default_coolify_admin_id) || "admin";
    const hasSavedPw = Boolean(bkMeta && bkMeta.has_saved_coolify_pw);
    const hasBackupKey = Boolean(bkMeta && bkMeta.has_saved_backup_key);
    const body = R3.openModal("☁️ Coolify 현재 상태 백업하기", `
      <div style="font-size:13.5px;line-height:1.6;color:#1e293b;">
        <div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;margin-bottom:10px;">
          <strong>Coolify 운영 서버</strong>의 현재 데이터를 읽기 전용으로 백업(<code>.tar.gz</code>)해 목록에 추가합니다. (원본 데이터 변경 없음)
        </div>
        <div style="display:grid;gap:8px;">
          <div>
            <label for="bkPullUrl" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">Coolify 서버 주소</label>
            <input id="bkPullUrl" class="bass-input" value="${E(defUrl)}" style="width:100%;min-height:44px;">
          </div>
          <div>
            <label for="bkPullKey" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">🔑 전용 백업 키 (<code>RENT3_BACKUP_KEY</code> · 권장, 비밀번호 불필요)</label>
            <input id="bkPullKey" name="r3_pull_bkey" class="bass-input" type="text" autocomplete="off" spellcheck="false" placeholder="${hasBackupKey ? "coolify.env에 저장된 키 사용" : "Coolify 환경변수 RENT3_BACKUP_KEY 값 입력"}" style="width:100%;min-height:44px;">
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label for="bkPullId" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">또는 관리인 아이디</label>
              <input id="bkPullId" class="bass-input" value="${E(defId)}" style="width:100%;min-height:44px;">
            </div>
            <div>
              <label for="bkPullPw" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;">관리인 비밀번호</label>
              <div style="display:flex;gap:4px;">
                <input id="bkPullPw" name="r3_pull_sec" class="bass-input" type="text" autocomplete="off" spellcheck="false" placeholder="${hasSavedPw ? "저장된 비밀번호 사용" : "비밀번호 직접 입력"}" style="flex:1;min-width:0;min-height:44px;-webkit-text-security:disc;">
                <button id="btnTogglePullPw" class="bass-btn" type="button" style="min-width:52px;min-height:44px;padding:0 10px;font-size:12.5px;">보기</button>
              </div>
            </div>
          </div>
          <div id="bkPullMfaWrap" style="display:${pendingMfaTicket ? "block" : "none"};">
            <label for="bkPullMfa" style="display:block;font-weight:700;font-size:12.5px;margin-bottom:3px;color:#1d4ed8;">🔐 Coolify 2단계 인증(OTP) 6자리 코드</label>
            <input id="bkPullMfa" class="bass-input" inputmode="numeric" placeholder="인증 앱 6자리 숫자" style="width:100%;min-height:44px;">
          </div>
          <label style="display:flex;align-items:center;gap:8px;min-height:40px;font-size:12.5px;color:#334155;">
            <input id="bkPullSave" type="checkbox" checked>
            <span>내 PC(<code>coolify.env</code>)에 저장해 다음부터 1클릭 백업</span>
          </label>
        </div>
        <div id="bkModalMsg" style="margin-top:8px;font-size:13px;color:${pendingMfaTicket ? "#1d4ed8" : "var(--err)"};">${E((preMfa && preMfa.message) || "")}</div>
        <div class="bass-row" style="gap:8px;margin-top:12px;">
          <button id="btnExecPullCoolify" class="bass-btn bass-btn--primary" type="button" style="flex:1;min-height:46px;">💾 Coolify 백업 만들기</button>
          <button id="btnCancelBkModal" class="bass-btn" type="button" style="min-height:46px;">취소</button>
        </div>
      </div>`);
    bindAntiAutofillPw(body, "bkPullPw", "btnTogglePullPw");
    body.querySelector("#btnCancelBkModal").addEventListener("click", () => R3.closeModal());
    body.querySelector("#btnExecPullCoolify").addEventListener("click", function () {
      const msg = body.querySelector("#bkModalMsg");
      msg.textContent = "";
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/backups/pull-coolify", {
          method: "POST",
          body: {
            target_url: body.querySelector("#bkPullUrl").value.trim(),
            backup_key: body.querySelector("#bkPullKey").value.trim(),
            admin_id: body.querySelector("#bkPullId").value.trim(),
            password: body.querySelector("#bkPullPw").value,
            mfa_ticket: pendingMfaTicket,
            mfa_code: pendingMfaTicket ? body.querySelector("#bkPullMfa").value.trim() : "",
            save_creds: Boolean(body.querySelector("#bkPullSave") && body.querySelector("#bkPullSave").checked),
          },
        });
        if (r.mfa_required && r.mfa_ticket) {
          pendingMfaTicket = r.mfa_ticket;
          body.querySelector("#bkPullMfaWrap").style.display = "block";
          msg.style.color = "#1d4ed8";
          msg.textContent = r.message || "2단계 인증 코드를 입력한 뒤 다시 눌러 주세요.";
          body.querySelector("#bkPullMfa").focus();
          return;
        }
        R3.closeModal();
        const createdName = (r.backup && r.backup.name) || "";
        Bass.updateAppAlert("success", r.message || "Coolify 백업을 만들었습니다.");
        const freshMeta = await renderOpsTab(createdName);
        showBackupResult(true, "Coolify 현재 상태 백업 완료", `생성 파일: <code>${E(createdName)}</code>`, createdName, freshMeta || bkMeta);
      }, "Coolify 백업 가져오는 중... ⏳");
    });
  }

  function bindMaintenanceAndAccountTools(bkMeta) {
    const btnUpRestore = document.getElementById("btnBkUploadRestore");
    if (btnUpRestore) {
      btnUpRestore.addEventListener("click", () => openUploadFileRestoreModal(bkMeta));
    }
    document.getElementById("btnBkRun").addEventListener("click", function () {
      // 로컬 8080에서도 '백업하기'는 항상 Coolify 운영 서버 현재 상태를 백업(.tar.gz)한다
      if (bkMeta && bkMeta.is_local) {
        if (!bkMeta.has_saved_backup_key && !bkMeta.has_saved_coolify_pw) {
          openPullCoolifyBackupModal(bkMeta, null);
          return;
        }
        Bass.withLock(this, async () => {
          try {
            const r = await Bass.api(APP_ID, "/backups/pull-coolify", { method: "POST", body: {} });
            if (r.mfa_required && r.mfa_ticket) {
              openPullCoolifyBackupModal(bkMeta, r);
              return;
            }
            const createdName = (r.backup && r.backup.name) || "";
            Bass.updateAppAlert("success", r.message || "Coolify 백업을 만들었습니다.");
            const freshMeta = await renderOpsTab(createdName);
            showBackupResult(true, "Coolify 현재 상태 백업 완료", `생성 파일: <code>${Bass.escapeHtml(createdName)}</code>`, createdName, freshMeta || bkMeta);
          } catch (err) {
            if (err && /비밀번호|인증|로그인|키/.test(err.message || "")) {
              const fullMsg = err.hint ? `${err.message} (${err.hint})` : err.message;
              openPullCoolifyBackupModal(
                { ...bkMeta, has_saved_coolify_pw: false, has_saved_backup_key: false },
                { message: fullMsg }
              );
              return;
            }
            throw err;
          }
        }, "Coolify 백업 가져오는 중... ⏳");
        return;
      }
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/backups/run", { method: "POST", body: {} });
        const createdName = (r.backup && r.backup.name) || "";
        Bass.updateAppAlert(r.verify.ok ? "success" : "warning", r.message);
        const freshMeta = await renderOpsTab(createdName);
        if (createdName) {
          showBackupResult(true, "Coolify 백업 완료", `생성 파일: <code>${Bass.escapeHtml(createdName)}</code>`, createdName, freshMeta || bkMeta);
        }
      }, "Coolify 백업 생성 중... ⏳");
    });
    elTabContent.querySelectorAll("[data-bk-more]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openBackupMenu(btn, btn.dataset.bkMore, bkMeta);
      });
    });
    loadMfa();

    document.getElementById("btnLf").addEventListener("click", () => {
      const sel = document.getElementById("lfRegion");
      const label = sel.options[sel.selectedIndex].text;
      window.open(`/rent3/leaflet.html?region=${encodeURIComponent(sel.value)}&label=${encodeURIComponent(label)}&campaign=leaflet1`, "_blank", "noopener");
    });
    document.getElementById("btnLp").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const E = Bass.escapeHtml;
        const r = await Bass.api(APP_ID, `/landlord-promo?channel=${document.getElementById("lpChannel").value}&season=${document.getElementById("lpSeason").value}`);
        const p = r.post;
        document.getElementById("lpResult").innerHTML = `
          <div style="font-weight:700;margin-bottom:4px;">제목</div><input id="lpTitle" class="bass-input" style="width:100%;min-height:44px;" value="${E(p.title)}">
          <div style="font-weight:700;margin:8px 0 4px;">본문 (직접 고칠 수 있어요)</div><textarea id="lpBody" class="bass-input" rows="16" style="width:100%;font-size:13px;line-height:1.6;">${E(p.content)}</textarea>
          ${p.tags ? `<div class="bass-muted" style="font-size:12.5px;">태그: ${p.tags.map((x) => "#" + E(x)).join(" ")}</div>` : ""}
          <div class="bass-muted" style="font-size:12.5px;margin-top:4px;">유입 추적 링크: <code>${E(p.link)}</code></div>
          <div class="bass-row" style="gap:8px;margin-top:8px;"><button id="lpCopy" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">📋 제목+본문 복사</button></div>
          <div style="margin-top:10px;font-weight:700;">올리기 전 확인</div>
          <ul style="margin:4px 0 0 18px;font-size:12.5px;line-height:1.7;">${p.checklist.map((x) => `<li>${E(x)}</li>`).join("")}</ul>`;
        document.getElementById("lpCopy").addEventListener("click", async () => {
          await R3.copyText(document.getElementById("lpTitle").value + "\n\n" + document.getElementById("lpBody").value);
          Bass.updateAppAlert("success", "복사했습니다. 광고 표시는 지우지 말고 올려 주세요.");
        });
      });
    });
    document.getElementById("btnAcq").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/acquisition/summary");
        const E = Bass.escapeHtml;
        const tbl = (title, rows) => `<div style="font-weight:700;margin:10px 0 4px;">${title}</div><table class="bass-table" style="width:100%;font-size:12.5px;"><thead><tr><th>구분</th><th>가입</th><th>가맹 승인</th><th>첫 방 등록</th><th>첫 수납</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${E(x.key)}</td><td>${x.signups}</td><td>${x.approved}</td><td>${x.with_room}</td><td>${x.with_payment}</td></tr>`).join("") || `<tr><td colspan="5">자료 없음</td></tr>`}</tbody></table>`;
        document.getElementById("acqResult").innerHTML = `전체 임대인 ${r.total_lessors}명 중 유입 표식이 있는 가입 <strong>${r.tracked}</strong>명` + tbl("채널(ref)별", r.by_ref) + tbl("캠페인별", r.by_campaign) + (r.by_from.length ? tbl("임차인 소개 코드별(상위 20)", r.by_from) : "") + `<div class="bass-muted" style="font-size:12.5px;margin-top:6px;">임차인이 '집주인에게 제안'을 보냈다고 기록한 횟수: ${r.invites_sent}회</div>`;
      });
    });
    document.getElementById("btnLgPrev").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const out = document.getElementById("lgResult");
        const ap = document.getElementById("btnLgApply");
        const r = await Bass.api(APP_ID, "/legacy-registry/preview");
        out.innerHTML = `계약 ${r.contracts_total}건 중 기록 대상 <strong>${r.to_mark}</strong>건(전자계약이 아닌 진행 중 계약)`;
        ap.disabled = r.to_mark === 0;
        ap.onclick = function () {
          if (!window.confirm(`${r.to_mark}건의 기존 입주자에게 '입주 전 등기부 확인 완료(이전 입주자)'를 기록합니다. 풀 전체를 자동 백업한 뒤 진행하며 출입 잠금·수납은 바꾸지 않습니다. 계속할까요?`)) return;
          Bass.withLock(ap, async () => {
            const res = await Bass.api(APP_ID, "/legacy-registry/apply", { method: "POST", body: { confirm: true } });
            Bass.updateAppAlert("success", res.message);
            out.innerHTML = `<strong>${Bass.escapeHtml(res.message)}</strong>`;
            ap.disabled = true;
          });
        };
      });
    });
    document.getElementById("btnRdPrev").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const out = document.getElementById("rdResult");
        const ap = document.getElementById("btnRdApply");
        const r = await Bass.api(APP_ID, "/room-defaults/preview");
        out.innerHTML = `호실 ${r.rooms_total}개 중 정리 대상 <strong>${r.rooms_to_clean}</strong>개 — 샘플 등기부 ${r.counts.registry} · 가전 옵션 ${r.counts.options} · 상태 설명 ${r.counts.status}${r.public_now ? ` · <span style="color:var(--err);font-weight:700;">현재 공개 매물 ${r.public_now}개 포함</span>` : ""}
          ${r.counts.door ? `<div class="bass-muted" style="font-size:12.5px;">도어락 기본값('2580*')인 방 ${r.counts.door}개는 실제로 쓰고 있을 수 있어 자동으로 바꾸지 않습니다(임대인이 직접 확인).</div>` : ""}`;
        ap.disabled = r.rooms_to_clean === 0;
        ap.onclick = function () {
          if (!window.confirm(`${r.rooms_to_clean}개 방의 샘플 값(등기부·옵션·상태 설명)을 비웁니다. 풀 전체를 자동 백업한 뒤 진행하며, 직접 고친 값은 건드리지 않습니다. 계속할까요?`)) return;
          Bass.withLock(ap, async () => {
            const res = await Bass.api(APP_ID, "/room-defaults/apply", { method: "POST", body: { confirm: true } });
            Bass.updateAppAlert("success", res.message);
            out.innerHTML = `<strong>${Bass.escapeHtml(res.message)}</strong>`;
            ap.disabled = true;
          });
        };
      });
    });
    document.getElementById("btnCarryPrev").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const E = Bass.escapeHtml;
        const out = document.getElementById("carryResult");
        const r = await Bass.api(APP_ID, "/carryover-split/preview");
        out.innerHTML = `<div>이월 합산 건 <strong>${r.total}</strong>개 — 분해 가능 <strong>${r.ok}</strong>개(새 납부 건 ${r.new_records}개 예정) · 검토 필요 <strong style="color:${r.review.length ? "var(--err)" : "var(--ok)"};">${r.review.length}</strong>개<br>
          금액 합계: 원본 ${Number(r.sum_ok_amount).toLocaleString("ko-KR")}원 → 분해 후 ${Number(r.sum_planned_amount).toLocaleString("ko-KR")}원 ${r.sum_ok_amount === r.sum_planned_amount ? "✅ 일치" : "❌ 불일치"}</div>
          ${(r.rows || []).slice(0, 12).map((x) => `<div class="bass-muted" style="font-size:12.5px;">${E(x.branch)} ${E(x.room_no)}호 ${E(x.tenant)} · ${Number(x.total).toLocaleString("ko-KR")}원 → ${x.months}개월 (${E(x.from)}~${E(x.to)}) ${x.status !== "OK" ? `<strong style="color:var(--err);">검토 필요: ${E(x.note)}</strong>` : ""}</div>`).join("")}
          ${r.rows.length > 12 ? `<div class="bass-muted" style="font-size:12.5px;">… 외 ${r.rows.length - 12}건</div>` : ""}`;
        const ap = document.getElementById("btnCarryApply");
        ap.disabled = !(r.ok > 0 && r.sum_ok_amount === r.sum_planned_amount);
        ap.onclick = function () {
          if (!window.confirm(`이월 합산 ${r.ok}건을 달별 ${r.new_records}개 건으로 분해합니다.\n풀 전체를 자동 백업한 뒤 진행하고, 계약마다 합계가 다르면 그 건만 되돌립니다.\n원본은 무효로 보관됩니다.\n\n계속할까요?`)) return;
          Bass.withLock(ap, async () => {
            const res = await Bass.api(APP_ID, "/carryover-split/apply", { method: "POST", body: { confirm: true } });
            Bass.updateAppAlert(res.identical_totals && !(res.rolled_back || []).length ? "success" : "warning", res.message);
            out.innerHTML = `<strong>${E(res.message)}</strong>`;
            ap.disabled = true;
          });
        };
      });
    });
    document.getElementById("btnDupScan").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const E = Bass.escapeHtml;
        const out = document.getElementById("dupResult");
        const r = await Bass.api(APP_ID, "/pool-duplicates");
        const ex = r.exact_duplicate_groups || [];
        const line = (p) => `${E(p.branch)} ${E(p.room_no)}호 ${E(p.billing_month)} · ${Number(p.amount).toLocaleString("ko-KR")}원 · 납부일 ${E(p.paid_date)} · <code>${E(p.id)}</code>`;
        out.innerHTML = `<div>납부 ${r.payments_total}건 점검 — <strong style="color:${r.removable_count ? "var(--err)" : "var(--ok)"};">내용이 같은 중복 ${r.removable_count}건</strong> · 같은 달 여러 건(참고) ${(r.same_month_multiple || []).length}건 · 같은 호실 계약 중복 ${(r.duplicate_contracts || []).length}건 · 임차인 중복 ${(r.duplicate_tenants || []).length}건 · 호실 중복 ${(r.duplicate_rooms || []).length}건</div>
          ${ex.slice(0, 20).map((g) => `<div style="padding:6px 0;border-bottom:1px solid var(--border);">남김: ${line(g.keep)}<br>${g.duplicates.map((d) => `<span style="color:var(--err);">지움 대상: ${line(d)}</span>`).join("<br>")}</div>`).join("")}
          ${(r.same_month_multiple || []).slice(0, 10).map((m) => `<div class="bass-muted" style="padding:4px 0;">참고(나눠 낸 정상 납부일 수 있음) ${E(m.contract)} ${E(m.billing_month)}: ${m.payments.map((p) => `${Number(p.amount).toLocaleString("ko-KR")}원(${E(p.paid_date)})`).join(" + ")}</div>`).join("")}
          ${r.removable_count ? `<button id="btnDupRemove" class="bass-btn" type="button" style="min-height:44px;margin-top:8px;">🧹 중복 ${r.removable_count}건 정리 (자동 백업 후)</button>` : ""}`;
        const rm = document.getElementById("btnDupRemove");
        if (rm) rm.addEventListener("click", function () {
          if (!window.confirm(`내용이 완전히 같은 중복 납부 ${r.removable_count}건을 지웁니다(가장 먼저 만든 건은 남김). 지우기 전에 풀 전체를 백업합니다. 계속할까요?`)) return;
          Bass.withLock(this, async () => {
            const res = await Bass.api(APP_ID, "/pool-duplicates/remove", { method: "POST", body: { apply: true } });
            Bass.updateAppAlert("success", res.message);
            out.innerHTML = `<strong>${E(res.message)}</strong>`;
          });
        });
      });
    });

    const lsrOut = document.getElementById("opsLessorResult");
    document.getElementById("btnLessorInvite").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/accounts/lessor-invite", { method: "POST", body: { id: document.getElementById("opsLessor").value } });
        const link = window.location.origin + r.url;
        lsrOut.innerHTML = `<strong>${Bass.escapeHtml(r.lessor_name)}님 (${Bass.escapeHtml(r.building_name)})</strong> — 아래 링크를 전달해 주세요(7일·1회).<br><input class="bass-input" readonly value="${Bass.escapeHtml(link)}" style="width:100%;margin-top:6px;" onclick="this.select()">`;
      });
    });
    document.getElementById("btnLessorRemind").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const lid = document.getElementById("opsLessor").value;
        const r = await Bass.api(APP_ID, `/accounts/lessors/${encodeURIComponent(lid)}/remind-password`, { method: "POST", body: {} });
        const link = window.location.origin + r.url;
        lsrOut.innerHTML = `<strong>${Bass.escapeHtml(r.message)}</strong><br><input class="bass-input" readonly value="${Bass.escapeHtml(link)}" style="width:100%;margin-top:6px;" onclick="this.select()">`;
        Bass.updateAppAlert("success", r.message);
      });
    });

    const out = document.getElementById("opsResult");
    document.getElementById("btnOpsInvite").addEventListener("click", function () {
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/accounts/invite", { method: "POST", body: { id: document.getElementById("opsTenant").value } });
        const link = window.location.origin + r.url;
        out.innerHTML = `<strong>${Bass.escapeHtml(r.tenant_name)}님 (${Bass.escapeHtml(r.room_no)}호)</strong> — 아래 링크를 문자로 보내거나 QR 로 보여 주세요. 지금만 보입니다.<br><input class="bass-input" readonly value="${Bass.escapeHtml(link)}" style="width:100%;margin-top:6px;" onclick="this.select()">`;
      });
    });
    document.getElementById("btnOpsRevoke").addEventListener("click", function () {
      if (!window.confirm("이 임차인의 간편 비밀번호와 바로가기 기기를 모두 해제합니다. 계속할까요?")) return;
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/accounts/revoke-shortcuts", { method: "POST", body: { id: document.getElementById("opsTenant").value } });
        out.textContent = r.message;
        await renderOpsTab();
      });
    });
    document.getElementById("btnOpsResetAct").addEventListener("click", function () {
      const label = document.getElementById("opsTenant").selectedOptions[0].textContent.trim();
      if (!window.confirm(`[${label}]\n비밀번호·간편 비밀번호·바로가기·입주 안내 링크·동의 기록·연결 요청을 모두 지우고 '가입 전' 처음 상태로 되돌립니다. (호실·계약·납부 내역은 그대로)\n연결·가입 과정을 다시 시험할 때 쓰세요. 계속할까요?`)) return;
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/accounts/reset-activation", { method: "POST", body: { id: document.getElementById("opsTenant").value } });
        out.innerHTML = `${Bass.escapeHtml(r.message)}<br><span class="bass-muted">${Bass.escapeHtml(r.hint || "")}</span>`;
        await renderOpsTab();
      });
    });
    document.getElementById("btnOpsTemp").addEventListener("click", function () {
      if (!window.confirm("임시 비밀번호를 발급하면 기존 비밀번호는 못 씁니다. 계속할까요?")) return;
      Bass.withLock(this, async () => {
        const r = await Bass.api(APP_ID, "/accounts/reset-password", { method: "POST", body: { kind: "tenant", id: document.getElementById("opsTenant").value } });
        out.innerHTML = `${Bass.escapeHtml(r.message)}<br>임시 비밀번호: <code style="font-size:16px;">${Bass.escapeHtml(r.temporary_password)}</code>`;
      });
    });
  }

  async function renderOpsTab(justCreatedName) {
    ensureBackupMenuStyle();
    closeBackupMenu();
    elTabContent.innerHTML = '<div class="bass-muted" style="padding:14px;">불러오는 중...</div>';
    const [bk, tn, ls] = await Promise.all([Bass.api(APP_ID, "/backups"), Bass.api(APP_ID, "/accounts/tenants"), Bass.api(APP_ID, "/accounts/lessors")]);
    const isLocalHost = ["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(window.location.hostname);
    bk.is_local = bk.is_local !== undefined ? Boolean(bk.is_local) : isLocalHost;
    const restoredName = String(bk.last_restored_backup || "");
    const newestCreated = String(justCreatedName || "");
    const rows = bk.backups.map((b) => {
      const isActiveRestored = Boolean(restoredName && restoredName === b.name);
      const isJustCreated = Boolean(newestCreated && newestCreated === b.name);
      const rowBg = isJustCreated ? "background:#eff6ff;border-radius:10px;padding:10px 8px;" : (isActiveRestored ? "background:#f0fdf4;border-radius:10px;padding:10px 8px;" : "");
      return `
      <div class="bk-row" ${rowBg ? `style="${rowBg}"` : ""}>
        <div class="bk-row__meta">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <code class="bk-row__name">${Bass.escapeHtml(b.name)}</code>
            ${isJustCreated ? '<span style="font-size:12px;font-weight:800;padding:2px 8px;border-radius:999px;background:#dbeafe;color:#1d4ed8;">🆕 방금 생성</span>' : ""}
            ${isActiveRestored ? '<span style="font-size:12px;font-weight:800;padding:2px 8px;border-radius:999px;background:#dcfce7;color:#166534;">✅ 현재 복원됨</span>' : ""}
          </div>
          <div class="bass-muted" style="font-size:12px;margin-top:2px;">${Bass.escapeHtml(b.created_at.replace("T", " "))} · ${fmtKb(b.size)}</div>
        </div>
        <button type="button" class="bk-more" data-bk-more="${Bass.escapeHtml(b.name)}" aria-haspopup="menu" aria-expanded="false" aria-label="${Bass.escapeHtml(b.name)} 작업 메뉴">⋯</button>
      </div>`;
    }).join("") || '<div class="bass-muted" style="font-size:13px;padding:10px 2px;">아직 백업이 없습니다. 위 [백업하기] 버튼을 눌러 첫 백업을 만드세요.</div>';
    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <h3 style="margin:0;">🛟 Data Pool 백업 · 복원</h3>
            <div class="bass-muted" style="font-size:12.5px;margin-top:4px;line-height:1.5;">
              현재 서버: <strong>${bk.is_local ? `🧪 Test용 서버 (로컬 8080 · ${Bass.escapeHtml(bk.pool_folder || "coolify_live")} · Coolify 원본 격리)` : "☁️ Coolify 운영 서버"}</strong>
              ${!bk.is_local ? (bk.server_backup_key_configured ? ' · <span style="color:#065f46;font-weight:700;">🔑 전용 키 적용됨</span>' : ' · <span style="color:#b45309;font-weight:700;">⚠️ 전용 키 미적용 (Redeploy 필요)</span>') : ""}
              ${bk.pool_revision ? ` · Pool <strong>v${Bass.escapeHtml(bk.pool_revision)}</strong>` : ""}
              · 최근 ${bk.keep}개 보관 · 각 항목의 <strong>⋯</strong>에서 복원·삭제
            </div>
          </div>
          <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
            <button id="btnBkRun" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;padding:0 18px;font-weight:800;">💾 Coolify 백업하기</button>
            <button id="btnBkUploadRestore" class="bass-btn" type="button" style="min-height:44px;padding:0 14px;font-weight:700;">🚑 깨어진 서버 데이터 복구</button>
          </div>
        </div>
        <div id="bkActionResult"></div>
        <div id="bkList" style="margin-top:4px;">${rows}</div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;" id="mfaCard">
        <h3>🔐 내 계정 2단계 인증 (인증 앱)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">비밀번호가 유출돼도 <strong>내 폰의 인증 앱 코드가 없으면 로그인할 수 없게</strong> 합니다(Google Authenticator·Microsoft Authenticator·Authy 등, 문자 요금 없음). 켜면 복구 코드 8개를 <strong>한 번만</strong> 보여 주니 안전한 곳에 보관하세요.</div>
        <div id="mfaBody" class="bass-muted">불러오는 중...</div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>📈 임대인 유입 현황 (채널별 가입 → 승인 → 첫 방 → 첫 수납)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">홍보 링크의 <code>?ref=채널&amp;campaign=캠페인</code> 값으로 어느 채널에서 가입했는지 셉니다. 방문 기록·연락처는 저장하지 않고, 임대인 가입 때 짧은 표식만 남깁니다. 표식 없이 가입한 임대인은 '(출처 없음)'입니다.</div>
        <button id="btnAcq" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">📈 현황 보기</button>
        <div id="acqResult" style="margin-top:10px;overflow-x:auto;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🖨️ 오프라인 QR 리플릿 (인천 시범)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">구·군을 고르면 그 지역 표식(<code>ref=offline-incheon-…</code>)이 든 QR 리플릿(A4)을 엽니다. 인쇄하거나 PDF로 저장해 열쇠점·도배점 등 <strong>허락받은 곳에 비치</strong>하세요. 우편함 투입은 건물 관리 규정을 확인하고, 이름·연락처를 수집하지 않습니다. 효과는 위 '유입 현황'에서 지역별 가입·승인 수로 봅니다.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
          <select id="lfRegion" class="bass-select" style="width:auto;min-height:44px;">
            ${[["incheon","인천 전체"],["incheon-namdong","인천 남동구"],["incheon-bupyeong","인천 부평구"],["incheon-michuhol","인천 미추홀구"],["incheon-yeonsu","인천 연수구"],["incheon-gyeyang","인천 계양구"],["incheon-seo","인천 서구"],["incheon-jung","인천 중구"],["incheon-dong","인천 동구"]].map((x) => `<option value="${x[0]}">${x[1]}</option>`).join("")}
          </select>
          <button id="btnLf" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🖨️ 리플릿 열기</button>
        </div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>📣 임대인 대상 홍보 글 (카페·밴드·블로그)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">운영자가 직접 올리는 글 초안입니다. 맨 앞 <strong>[광고] 표시</strong>를 지우거나 후기처럼 바꾸지 마세요. 요금은 실제 조건에서 읽어 옵니다. 올리기 전 아래 규정 확인 목록을 지켜 주세요.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
          <select id="lpChannel" class="bass-select" style="width:auto;min-height:44px;"><option value="cafe">☕ 네이버 카페</option><option value="band">👥 네이버 밴드</option><option value="blog">📝 네이버 블로그</option></select>
          <select id="lpSeason" class="bass-select" style="width:auto;min-height:44px;"><option value="none">상시</option><option value="vat_jan">1월 부가세철</option><option value="tax_may">5월 종소세철</option><option value="vat_jul">7월 부가세철</option></select>
          <button id="btnLp" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">✍️ 글 만들기</button>
        </div>
        <div id="lpResult" style="margin-top:10px;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>📜 기존 입주자 등기부 확인 완료 처리</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">입주 전 등기부 확인은 <strong>공동 전자계약으로 새로 체결한 계약</strong>에서 임차인이 합니다. 전자계약이 아닌 <strong>기존 입주자</strong>는 이미 살고 있어 다시 할 대상이 아니므로 '확인 완료(이전 입주자)'로 기록합니다. 출입 정보 잠금·수납·계약 조건은 바꾸지 않습니다. [미리보기]는 아무것도 바꾸지 않고, [백업 후 기록]은 자동 백업 뒤에 진행합니다.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;"><button id="btnLgPrev" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🔎 미리보기</button><button id="btnLgApply" class="bass-btn" type="button" style="min-height:44px;" disabled>📜 백업 후 기록</button></div>
        <div id="lgResult" style="margin-top:10px;font-size:13px;line-height:1.7;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🧹 방의 샘플 값 정리 (가짜 등기부·옵션)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">예전에는 모든 방에 <strong>샘플 등기부(소유자 '김임대'·권리 깨끗함)·가전 옵션 5개·상태 설명</strong>이 자동으로 들어갔습니다. 실제 정보가 아닌데 공개 매물에 '등기클린'으로 나올 수 있어, <strong>샘플과 정확히 같은 값만</strong> 비웁니다(직접 고친 값·실제 등기부 값은 그대로). [미리보기]는 아무것도 바꾸지 않고, [백업 후 정리]는 자동 백업 뒤에 진행합니다.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;"><button id="btnRdPrev" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🔎 미리보기</button><button id="btnRdApply" class="bass-btn" type="button" style="min-height:44px;" disabled>🧹 백업 후 정리</button></div>
        <div id="rdResult" style="margin-top:10px;font-size:13px;line-height:1.7;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🧮 이관 '이전 입금 합산' 건 달별 분해</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">장부 이관 때 여러 달의 입금을 한 건으로 합쳐 넣은 납부를 <strong>달마다 한 건</strong>으로 풀어, 달별 옮기기·무효 처리가 가능하게 합니다. 합계는 바뀌지 않습니다. <strong>[미리보기]는 아무것도 바꾸지 않고</strong>, [백업 후 반영]은 풀 전체를 <strong>자동 백업</strong>한 뒤 진행하며 계약마다 입금·미납·선수금 합계가 다르면 그 건만 즉시 되돌립니다. 원본은 지우지 않고 보관합니다.</div>
        <div class="bass-row" style="gap:8px;flex-wrap:wrap;">
          <button id="btnCarryPrev" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🔎 미리보기</button>
          <button id="btnCarryApply" class="bass-btn" type="button" style="min-height:44px;" disabled>🧮 백업 후 반영</button>
        </div>
        <div id="carryResult" style="margin-top:10px;font-size:13px;line-height:1.7;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🔎 Data Pool 중복 점검</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">엑셀·장부를 여러 번 읽어 들였거나 같은 입금이 두 번 기록됐는지 점검합니다. <strong>점검만으로는 아무것도 바뀌지 않습니다.</strong> 내용이 완전히 같은 납부만 [중복 정리]로 지울 수 있고(가장 먼저 만든 한 건을 남김), 지우기 전에 자동 백업합니다.</div>
        <button id="btnDupScan" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🔎 중복 점검</button>
        <div id="dupResult" style="margin-top:10px;font-size:13px;line-height:1.7;"></div>
      </div>
      <div class="bass-card" style="margin-bottom:14px;">
        <h3>🏢 임대인 암호 설정 · 6개월 변경 권유</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">전화로 본인 확인을 마친 임대인에게 <strong>1회용 비밀번호 설정 링크</strong>(7일 유효, 4칸 대조 필수)를 보내거나, 6개월(180일)이 지난 임대인에게 <strong>새 암호 설정 권유 채팅·링크</strong>를 보냅니다(새 비밀번호를 정하기 전까지 기존 비밀번호와 등록 기기는 유지됩니다).</div>
        <select id="opsLessor" class="bass-select" style="width:100%;min-height:44px;margin-bottom:8px;">
          ${(ls.lessors || []).map((l) => `<option value="${Bass.escapeHtml(l.id)}">${Bass.escapeHtml(l.building_name || l.branch)} · ${Bass.escapeHtml(l.name)}${l.activated ? " (가입됨" + (l.days_since_change != null ? ` · ${l.days_since_change}일 경과` : "") + ")" : " (미설정)"}${l.due_6m ? " · ⚠️ 6개월 경과 권유 대상" : ""}${l.invite_pending ? " · 링크 대기" : ""}</option>`).join("")}
        </select>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btnLessorInvite" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">🔑 임대인 암호 설정 링크 발급</button>
          <button id="btnLessorRemind" class="bass-btn" type="button" style="min-height:44px;">🔒 6개월 새 암호 설정 권유 발송</button>
        </div>
        <div id="opsLessorResult" style="margin-top:10px;font-size:13px;word-break:break-all;"></div>
      </div>
      <div class="bass-card">
        <h3>🔑 입주 임차인 계정</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">가져온 임차인은 쓸 수 있는 비밀번호가 없습니다. <strong>입주 안내 링크</strong>(7일·1회)를 만들어 전해 주거나, 임대인이 호실 화면의 [입주 안내 카드]로 직접 만들 수도 있습니다. 링크를 못 쓰는 사정이면 <strong>임시 비밀번호</strong>를 발급하세요(본인에게만 전달).</div>
        <select id="opsTenant" class="bass-select" style="width:100%;min-height:44px;margin-bottom:8px;">
          ${tn.tenants.map((t) => `<option value="${Bass.escapeHtml(t.id)}">${Bass.escapeHtml(t.branch)} ${Bass.escapeHtml(t.room_no)}호 ${Bass.escapeHtml(t.name)}${t.invite ? " · 안내 링크 대기" : ""}${t.devices ? ` · 바로가기 ${t.devices}대` : ""}</option>`).join("")}
        </select>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btnOpsInvite" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">입주 안내 링크 만들기</button>
          <button id="btnOpsTemp" class="bass-btn" type="button" style="min-height:44px;">임시 비밀번호 발급</button>
          <button id="btnOpsRevoke" class="bass-btn" type="button" style="min-height:44px;">📵 분실 폰 바로가기 전체 해제</button>
          <button id="btnOpsResetAct" class="bass-btn" type="button" style="min-height:44px;">↩ 가입 상태 초기화 (재시험)</button></div>
        <div id="opsResult" style="margin-top:10px;font-size:13px;word-break:break-all;"></div>
      </div>
      <div class="bass-card" id="ttCard" style="margin-top:14px;">
        <h3>🧪 시험 임차인 등록</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">실사용 확인용으로 호실 하나와 <strong>0원 계약</strong> 임차인을 등록합니다(공개 매물에는 나오지 않음). 먼저 <strong>점검</strong>으로 확인한 뒤 <strong>등록</strong>하세요 — 등록 전에 풀 전체를 자동 백업하고, 같은 호실·임차인이 있으면 아무것도 만들지 않습니다.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input id="ttBranch" class="bass-input" value="main" placeholder="지점 코드 (예: main)" aria-label="지점 코드" style="min-height:44px;">
          <input id="ttRoom" class="bass-input" value="701" placeholder="호실" aria-label="호실" inputmode="numeric" style="min-height:44px;">
          <input id="ttName" class="bass-input" value="민흥식" placeholder="성함" aria-label="성함" style="min-height:44px;">
          <input id="ttPhone" class="bass-input" value="010-3269-3343" placeholder="휴대폰" aria-label="휴대폰" inputmode="tel" style="min-height:44px;">
        </div>
        <label style="display:block;min-height:44px;padding:10px 0;font-size:13.5px;"><input id="ttRaise" type="checkbox"> 호실 한도가 모자라면 한 칸 올리기</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btnTtCheck" class="bass-btn" type="button" style="min-height:44px;">🔎 점검(변경 없음)</button>
          <button id="btnTtApply" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">✅ 등록</button></div>
        <div id="ttResult" style="margin-top:10px;font-size:13px;line-height:1.6;"></div>
      </div>
      <div class="bass-card" id="tiCard" style="margin-top:14px;">
        <h3>🧪 시험 예비임차인 본인인증 처리</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">가짜 번호라 문자 인증번호를 받을 수 없는 <strong>시험용 예비임차인</strong>(포털에서 가입만 한 계정)을 본인인증 완료로 표시합니다. 입주 중인 임차인·이미 인증된 계정은 바꾸지 않고, 기록에는 <strong>시험용 인증</strong>으로 남습니다. 먼저 <strong>점검</strong>으로 확인한 뒤 <strong>처리</strong>하세요 — 처리 전에 풀 전체를 자동 백업합니다.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input id="tiName" class="bass-input" value="홍길동" placeholder="성함" aria-label="성함" style="min-height:44px;">
          <input id="tiPhone" class="bass-input" value="010-1111-2222" placeholder="휴대폰" aria-label="휴대폰" inputmode="tel" style="min-height:44px;">
        </div>
        <input id="tiPw" class="bass-input" type="text" autocomplete="off" placeholder="새 비밀번호 (선택 — 적으면 비밀번호도 새로 정합니다)" aria-label="새 비밀번호" style="min-height:44px;width:100%;margin-top:8px;">
        <div class="bass-muted" style="font-size:12px;margin-top:4px;">비밀번호는 8자 이상, 영문과 숫자를 모두 포함해야 합니다(예: Test1234). 새로 정하면 그 계정의 로그인 잠금과 간편 비밀번호도 풀립니다.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button id="btnTiCheck" class="bass-btn" type="button" style="min-height:44px;">🔎 점검(변경 없음)</button>
          <button id="btnTiApply" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">✅ 처리 (본인인증 · 비밀번호)</button></div>
        <div id="tiResult" style="margin-top:10px;font-size:13px;line-height:1.6;"></div>
      </div>
      <div class="bass-card" id="tvCard" style="margin-top:14px;">
        <h3>🧪 시험 호실 비우기 (공실 매물로 다시 공개)</h3>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.7;margin-bottom:8px;">'시험 임차인 등록'으로 만든 <strong>0원 계약</strong> 호실(예: 701호)을 퇴실 확정한 것처럼 비웁니다. 시험 임차인은 퇴실 처리, 계약은 종료되고 호실은 <strong>공실 매물</strong>로 공개되어 임차인 화면 '계약할 집 고르기'에 나옵니다. 실제 입주자 호실은 바꾸지 않습니다. 먼저 <strong>점검</strong>, 처리 전에는 풀 전체를 자동 백업합니다.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input id="tvBranch" class="bass-input" value="main" placeholder="지점 코드" aria-label="지점 코드" style="min-height:44px;">
          <input id="tvRoom" class="bass-input" value="701" placeholder="호실" aria-label="호실" inputmode="numeric" style="min-height:44px;">
          <input id="tvDep" class="bass-input" type="number" value="5000000" placeholder="보증금(원)" aria-label="보증금" style="min-height:44px;">
          <input id="tvRent" class="bass-input" type="number" value="300000" placeholder="월세(원)" aria-label="월세" style="min-height:44px;">
        </div>
        <div class="bass-muted" style="font-size:12px;margin-top:4px;">보증금·월세는 호실에 값이 없을 때만 채웁니다(전출 예정 매물등록 때 입력한 조건이 있으면 그 값을 씁니다).</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button id="btnTvCheck" class="bass-btn" type="button" style="min-height:44px;">🔎 점검(변경 없음)</button>
          <button id="btnTvApply" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;">✅ 비우고 매물 공개</button></div>
        <div id="tvResult" style="margin-top:10px;font-size:13px;line-height:1.6;"></div>
      </div>`;

    bindTestTools();
    bindMaintenanceAndAccountTools(bk);
    return bk;
  }

  const ADMIN_AI_QUICK_OPTIONS_HTML = `
    <option value="">⚡ 빠른 조회 · 메뉴 바로 이동 선택...</option>
    <optgroup label="🔎 AI 빠른 조회">
      <option value="q:이번 달 미납 호실 알려줘">❗ 이번 달 미납 호실</option>
      <option value="q:현재 공실 현황 알려줘">🚪 공실 현황</option>
      <option value="q:만기 임박 계약 알려줘">⏰ 만기 임박 계약</option>
      <option value="q:최근 수납 10건 보여줘">🧾 최근 수납 10건</option>
    </optgroup>
    <optgroup label="🚀 관리인 메뉴 이동">
      <option value="nav:support">💬 채팅 · 원격 지원</option>
      <option value="nav:lessors">🏢 임대인 가맹 · 월 가맹비</option>
      <option value="nav:portfolio">📊 전 지점 건물 현황</option>
      <option value="nav:ops">🛟 운영 안전 · 백업 · 계정</option>
      <option value="nav:pool">📂 Data Pool 탐색기</option>
      <option value="nav:pool_hub">🌐 통합 Data Pool 허브</option>
    </optgroup>
  `;

  function navigateAdminMenu(key, closeIfModal) {
    const map = {
      support: { label: "채팅 · 원격 지원", run: () => A.switchAdminTab && A.switchAdminTab("support") },
      lessors: { label: "임대인 가맹 · 월 가맹비", run: () => A.switchAdminTab && A.switchAdminTab("lessors") },
      portfolio: { label: "전 지점 건물 현황", run: () => A.switchAdminTab && A.switchAdminTab("portfolio") },
      ops: { label: "운영 안전 · 백업 · 계정", run: () => A.switchAdminTab && A.switchAdminTab("ops") },
      pool: { label: "Data Pool 탐색기", run: () => A.switchAdminTab && A.switchAdminTab("pool") },
      pool_hub: { label: "통합 Data Pool 허브", run: () => { window.location.href = "/rent3/pool.html"; } },
    };
    const item = map[key];
    if (!item) return false;
    if (closeIfModal && window.R3 && R3.closeModal) R3.closeModal();
    Bass.updateAppAlert("info", `🚀 '${item.label}' 메뉴로 이동했습니다.`);
    item.run();
    return true;
  }

  function tryAdminMenuCommand(rawQ, closeIfModal) {
    const s = String(rawQ || "").trim();
    const compact = s.replace(/\s+/g, "").toLowerCase();
    if (!compact) return false;
    const hasDateOrRoom = /\d{4}[.\-/]\d{1,2}|\d{1,2}\s*월|\d{2,4}\s*호/.test(s);
    const looksDataQuery = /(수납내역|입금내역|납부내역|미납호실|공실현황|만기임박|최근수납|얼마|몇건)/.test(compact);
    if (hasDateOrRoom || looksDataQuery) return false;

    if (/채팅|원격지원|고객문의|지원채팅/.test(compact)) return navigateAdminMenu("support", closeIfModal);
    if (/가맹|임대인심사|월이용료/.test(compact)) return navigateAdminMenu("lessors", closeIfModal);
    if (/건물현황|지점현황|전지점|포트폴리오/.test(compact)) return navigateAdminMenu("portfolio", closeIfModal);
    if (/백업|복원|운영안전|2단계|mfa|시험임차인|시험계정|중복점검/.test(compact)) return navigateAdminMenu("ops", closeIfModal);
    if (/통합.*풀|데이터풀허브|풀허브/.test(compact)) return navigateAdminMenu("pool_hub", closeIfModal);
    if (/데이터풀|풀탐색|감사스트림/.test(compact)) return navigateAdminMenu("pool", closeIfModal);
    return false;
  }

  async function renderPoolTab() {
    const events = (S.ov && S.ov.recent_events) || [];
    const E = Bass.escapeHtml;

    // 원문 보기·검색·수정은 '공동 JSON Data Pool 허브' 한 화면으로 합쳤다(파일 카드 선택 → 검색 → 원문/JSON 수정)
    elTabContent.innerHTML = `
      <div class="bass-card" style="margin-bottom:14px;">
        <div class="bass-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <h3 style="margin:0;">🤖 AI 자연어 조회</h3>
          <span class="bass-badge bass-badge--ok">🔒 읽기 전용 · 원본 수정 불가</span>
        </div>
        <div class="bass-muted" style="font-size:12.5px;line-height:1.6;margin:6px 0 10px;">날짜·이름·호실·미납·공실·만기를 말로 묻거나 메뉴 이름을 말하면 바로 이동합니다(비밀번호·도어락·계좌번호 제외).</div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:nowrap;">
          <input id="admAiPoolQ" class="bass-input" style="flex:1;min-width:0;min-height:44px;" placeholder="예: 11월 목표액, 안동기 수납, 백업, 채팅">
          <span class="r3-quick-pick" title="빠른 조회 · 관리인 메뉴 이동">
            <span class="bass-btn r3-quick-pick__btn" aria-hidden="true">▾</span>
            <select id="admAiQuickSelect" class="r3-quick-pick__sel" aria-label="빠른 조회 및 관리인 메뉴 이동">${ADMIN_AI_QUICK_OPTIONS_HTML}</select>
          </span>
          <button id="btnAdmAiPoolMic" class="bass-btn r3-mic-btn" type="button" aria-label="음성 입력" title="음성으로 말하기">🎤</button>
          <button id="btnAdmAiPoolGo" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;padding:0 12px;flex:none;white-space:nowrap;">🔎</button>
        </div>
        <div id="admAiPoolResult" style="margin-top:10px;"></div>
      </div>

      <div class="bass-card" style="margin-bottom:14px;">
        <h3>📂 공동 JSON Data Pool — 원문 보기 · 검색 · 수정</h3>
        <div class="bass-muted" style="font-size:13px;line-height:1.7;margin:6px 0 10px;">파일별 현황 카드를 눌러 원문을 보고, 글자로 검색하고, 찾은 건을 JSON 으로 고칠 수 있습니다(수정은 사유 필수·전후 기록). 다른 앱에 로그인하지 않아도 됩니다.</div>
        <a class="bass-btn bass-btn--primary" href="/rent3/pool.html" style="min-height:46px;display:inline-flex;align-items:center;">📂 Data Pool 열기</a>
      </div>

      <div class="bass-card">
        <h3>⚡ 실시간 객체 업데이트 감사 스트림 (<code>_events.jsonl</code> 최근 20건)</h3>
        ${events.slice(0, 20).map((e) => `
          <div style="padding:7px 8px;border-bottom:1px solid var(--border);font-size:12.5px;">
            <code>${E(e.at)}</code> · <span class="bass-badge">${E(e.app_source)}</span>
            <strong>${E(e.collection)}.json</strong> [${E(e.action)}] — ${E(e.summary)}
          </div>
        `).join("")}
      </div>
    `;

    const qInput = document.getElementById("admAiPoolQ");
    const qMic = document.getElementById("btnAdmAiPoolMic");
    const qBtn = document.getElementById("btnAdmAiPoolGo");
    const qSel = document.getElementById("admAiQuickSelect");
    const qOut = document.getElementById("admAiPoolResult");
    async function runAdmAi(customQ, opts) {
      const q = (customQ != null ? String(customQ) : qInput.value).trim();
      if (!q) { Bass.updateAppAlert("warning", "궁금한 내용이나 이동할 메뉴를 입력해 주세요. 예: 2026.11.25 안동기 수납내역 찾아줘"); return; }
      qInput.value = q;
      const skipMenu = Boolean(opts && opts.skipMenu);
      if (!skipMenu && tryAdminMenuCommand(q, false)) return;
      qOut.innerHTML = '<div class="bass-muted" style="font-size:13px;">🔎 Data Pool에서 조회 중...</div>';
      const r = await Bass.api(APP_ID, "/pool-ai-query", { method: "POST", body: { question: q, allow_menu: !skipMenu } });
      if (!skipMenu && r.mode === "menu" && r.menu_id && navigateAdminMenu(r.menu_id, false)) {
        qOut.innerHTML = "";
        return;
      }
      const cols = r.columns || [];
      const rows = r.rows || [];
      const tbl = rows.length && cols.length
        ? `<div style="overflow-x:auto;margin-top:8px;"><table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr>${cols.map((c) => `<th style="text-align:left;padding:7px 8px;border-bottom:2px solid var(--border);white-space:nowrap;">${E(c)}</th>`).join("")}</tr></thead>
            <tbody>${rows.map((row) => `<tr>${cols.map((c) => `<td style="padding:7px 8px;border-bottom:1px solid var(--border);white-space:nowrap;">${E(row[c] == null ? "" : String(row[c]))}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>`
        : "";
      qOut.innerHTML = `<div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:13.5px;line-height:1.6;">
        <strong>🤖 ${E(r.answer || "")}</strong>
        <span style="font-size:12px;opacity:.8;margin-left:6px;">(총 ${Number(r.total || 0)}건 · 읽기 전용${r.ai_enhanced ? " · AI 요약" : ""})</span>
      </div>${tbl}`;
    }
    qBtn.addEventListener("click", function () { Bass.withLock(this, () => runAdmAi(), "조회 중... ⏳"); });
    qInput.addEventListener("keydown", (e) => { if (e.key === "Enter") qBtn.click(); });
    if (qMic && window.R3 && R3.bindVoiceInput) {
      R3.bindVoiceInput(qMic, qInput, (txt) => {
        Bass.withLock(qBtn, () => runAdmAi(txt), "조회 중... ⏳");
      });
    }
    if (qSel) {
      qSel.addEventListener("change", () => {
        const v = qSel.value;
        qSel.value = "";
        if (!v) return;
        if (v.startsWith("nav:")) navigateAdminMenu(v.slice(4), false);
        else if (v.startsWith("q:")) Bass.withLock(qBtn, () => runAdmAi(v.slice(2), { skipMenu: true }), "조회 중... ⏳");
      });
    }
  }

  function openAdminAiQueryModal() {
    const E = Bass.escapeHtml;
    const body = R3.openModal("🤖 AI 자연어 조회 (전 지점 · 읽기 전용)", `
      <div style="font-size:13px;line-height:1.6;color:#1e293b;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="bass-muted">수납·미납·공실·만기를 말로 묻거나 메뉴 이름을 말하면 바로 이동합니다.</span>
          <span class="bass-badge bass-badge--ok">🔒 읽기 전용</span>
        </div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:nowrap;">
          <input id="admModalAiQ" class="bass-input" style="flex:1;min-width:0;min-height:44px;" placeholder="예: 11월 목표액, 안동기 수납, 백업, 채팅">
          <span class="r3-quick-pick" title="빠른 조회 · 관리인 메뉴 이동">
            <span class="bass-btn r3-quick-pick__btn" aria-hidden="true">▾</span>
            <select id="admModalAiQuickSelect" class="r3-quick-pick__sel" aria-label="빠른 조회 및 관리인 메뉴 이동">${ADMIN_AI_QUICK_OPTIONS_HTML}</select>
          </span>
          <button id="btnAdmModalAiMic" class="bass-btn r3-mic-btn" type="button" aria-label="음성 입력" title="음성으로 말하기">🎤</button>
          <button id="btnAdmModalAiGo" class="bass-btn bass-btn--primary" type="button" style="min-height:44px;padding:0 12px;flex:none;white-space:nowrap;">🔎</button>
        </div>
        <div id="admModalAiRes" style="margin-top:10px;max-height:52vh;overflow:auto;"></div>
      </div>`);
    const qInput = body.querySelector("#admModalAiQ");
    const qMic = body.querySelector("#btnAdmModalAiMic");
    const qBtn = body.querySelector("#btnAdmModalAiGo");
    const qSel = body.querySelector("#admModalAiQuickSelect");
    const qOut = body.querySelector("#admModalAiRes");
    async function runQ(customQ, opts) {
      const q = (customQ != null ? String(customQ) : qInput.value).trim();
      if (!q) { qOut.innerHTML = '<div style="color:var(--warn);font-size:13px;">궁금한 내용이나 이동할 메뉴를 입력하거나 🎤 말씀해 주세요.</div>'; return; }
      qInput.value = q;
      const skipMenu = Boolean(opts && opts.skipMenu);
      if (!skipMenu && tryAdminMenuCommand(q, true)) return;
      qOut.innerHTML = '<div class="bass-muted" style="font-size:13px;">🔎 조회 중...</div>';
      const r = await Bass.api(APP_ID, "/pool-ai-query", { method: "POST", body: { question: q, allow_menu: !skipMenu } });
      if (!skipMenu && r.mode === "menu" && r.menu_id && navigateAdminMenu(r.menu_id, true)) return;
      const cols = r.columns || [];
      const rows = r.rows || [];
      const tbl = rows.length && cols.length
        ? `<div style="overflow-x:auto;margin-top:8px;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">
            <thead><tr>${cols.map((c) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);white-space:nowrap;">${E(c)}</th>`).join("")}</tr></thead>
            <tbody>${rows.map((row) => `<tr>${cols.map((c) => `<td style="padding:6px 8px;border-bottom:1px solid var(--border);white-space:nowrap;">${E(row[c] == null ? "" : String(row[c]))}</td>`).join("")}</tr>`).join("")}</tbody>
          </table></div>`
        : "";
      qOut.innerHTML = `<div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:13px;line-height:1.6;">
        <strong>🤖 ${E(r.answer || "")}</strong>
        <span style="font-size:12px;opacity:.8;margin-left:6px;">(총 ${Number(r.total || 0)}건 · 읽기 전용${r.ai_enhanced ? " · AI 요약" : ""})</span>
      </div>${tbl}`;
    }
    qBtn.addEventListener("click", function () { Bass.withLock(this, () => runQ(), "조회 중... ⏳"); });
    qInput.addEventListener("keydown", (e) => { if (e.key === "Enter") qBtn.click(); });
    if (qMic && window.R3 && R3.bindVoiceInput) {
      R3.bindVoiceInput(qMic, qInput, (txt) => {
        Bass.withLock(qBtn, () => runQ(txt), "조회 중... ⏳");
      });
    }
    if (qSel) {
      qSel.addEventListener("change", () => {
        const v = qSel.value;
        qSel.value = "";
        if (!v) return;
        if (v.startsWith("nav:")) navigateAdminMenu(v.slice(4), true);
        else if (v.startsWith("q:")) Bass.withLock(qBtn, () => runQ(v.slice(2), { skipMenu: true }), "조회 중... ⏳");
      });
    }
    setTimeout(() => qInput.focus(), 60);
  }

  Object.assign(A, { renderOpsTab, renderPoolTab, openAdminAiQueryModal });
})();
