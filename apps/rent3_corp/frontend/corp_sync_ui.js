/* apps/rent3_corp/frontend/corp_sync_ui.js
 * 법인 임대 관리 UI 공통 모듈:
 *  - 비차단 토스트 알림 (r3CorpToast)
 *  - 반응형 표 래퍼 + 10행 이상 대형 표 즉시 검색 필터 + 권한별 금액 마스킹 배지 (enhanceMainDom)
 *  - Rent3 <-> 법인 동기화 상태 배지, 수동 재시도(r3SyncRetry), 최근 10건 이력 표
 */
(function () {
  "use strict";

  function r3CorpToast(msg, level) {
    let host = document.getElementById("r3ToastHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "r3ToastHost";
      host.className = "r3-toast-host";
      document.body.appendChild(host);
    }
    const item = document.createElement("div");
    item.className = "r3-toast r3-toast-" + (level || "info");
    item.textContent = String(msg || "");
    host.appendChild(item);
    setTimeout(() => { item.remove(); }, 3200);
  }
  window.r3CorpToast = r3CorpToast;

  function attachTableFilter(tblEl) {
    const rows = Array.from(tblEl.querySelectorAll("tr")).slice(1);
    if (rows.length < 10) return;
    if (tblEl.dataset.r3Filtered) return;
    tblEl.dataset.r3Filtered = "1";
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px 10px;background:#f8fafc;border-bottom:1px solid #e2e8f0;";
    const inp = document.createElement("input");
    inp.type = "search";
    inp.placeholder = "🔎 표 내 검색 (" + rows.length + "건 중 필터)...";
    inp.style.cssText = "flex:1;max-width:320px;margin:0;min-height:34px;";
    const cnt = document.createElement("span");
    cnt.className = "note";
    cnt.textContent = rows.length + "건";
    inp.addEventListener("input", () => {
      const q = inp.value.trim().toLowerCase();
      let shown = 0;
      rows.forEach((tr) => {
        const hit = !q || tr.textContent.toLowerCase().includes(q);
        tr.style.display = hit ? "" : "none";
        if (hit) shown += 1;
      });
      cnt.textContent = shown + " / " + rows.length + "건";
    });
    bar.appendChild(inp);
    bar.appendChild(cnt);
    tblEl.parentNode.insertBefore(bar, tblEl);
  }

  function enhanceMainDom() {
    const main = document.getElementById("main");
    if (main) {
      main.querySelectorAll("table").forEach((t) => {
        if (!t.parentElement || !t.parentElement.classList.contains("r3-tbl-wrap")) {
          const wrap = document.createElement("div");
          wrap.className = "r3-tbl-wrap";
          t.parentNode.insertBefore(wrap, t);
          wrap.appendChild(t);
        }
        attachTableFilter(t);
      });
    }
    const who = document.getElementById("who");
    if (who && window.ME && ME.can && !ME.can.view_amount && !document.getElementById("r3MaskBadge")) {
      const b = document.createElement("span");
      b.id = "r3MaskBadge";
      b.className = "r3-badge r3-badge-warn";
      b.style.marginLeft = "6px";
      b.textContent = "🔒 금액 마스킹 권한";
      who.after(b);
    }
  }
  window.r3EnhanceCorpDom = enhanceMainDom;

  function renderSyncBar(sync) {
    if (!sync || !sync.enabled) return "";
    const last = sync.last_run;
    let badge = '<span class="r3-badge r3-badge-info">동기화 대기</span>';
    let detail = "아직 동기화 이력이 없습니다.";
    if (last) {
      if (last.status === "OK") {
        badge = last.reconciled
          ? '<span class="r3-badge r3-badge-ok">✅ 원본 대조 일치</span>'
          : '<span class="r3-badge r3-badge-warn">⚠️ 점검 필요 (' + Number(last.issues_count || 0) + '건)</span>';
        detail = "최근 동기화: <b>" + esc((last.finished_at || "").replace("T", " ")) + "</b> · 지점 <b>" + esc(sync.branch || "-") + "</b> · 해시 <code>" + esc(last.pool_hash || "-") + "</code>";
      } else if (last.status === "WAITING") {
        badge = '<span class="r3-badge r3-badge-info">⏳ 계약 대기</span>';
        detail = esc(last.error_message || "임대 계약이 등록되면 자동 동기화됩니다.");
      } else {
        badge = '<span class="r3-badge r3-badge-bad">❌ 동기화 오류</span>';
        detail = esc(last.error_message || "동기화 중 오류가 발생했습니다. 다시 시도해 주세요.");
      }
    }
    return '<div class="r3-sync-bar" id="r3SyncBar">'
      + '<div class="r3-sync-bar-meta"><strong>🔄 임대 관리 동기화</strong> ' + badge + ' <span>' + detail + '</span></div>'
      + '<button class="act" type="button" onclick="r3SyncRetry(this)">🔄 지금 다시 동기화</button>'
      + '</div>';
  }
  window.r3RenderSyncBar = renderSyncBar;

  window.r3SyncRetry = async (btn) => {
    if (btn) { btn.disabled = true; btn.textContent = "동기화 중..."; }
    try {
      const res = await api("/api/sync/retry", { method: "POST" });
      if (res.status === "OK") r3CorpToast("임대 관리 데이터 동기화를 완료했습니다.", "ok");
      else if (res.status === "WAITING") r3CorpToast("연결 지점에 계약이 아직 없어 대기 상태입니다.", "info");
      else r3CorpToast("동기화 오류: " + (res.error_message || "다시 확인해 주세요."), "bad");
      const curBtn = document.querySelector("#nav button.on");
      await window.show(curBtn ? curBtn.textContent : "대시보드");
    } catch (e) {
      r3CorpToast("동기화 실패: " + e, "bad");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "🔄 지금 다시 동기화"; }
    }
  };
})();
