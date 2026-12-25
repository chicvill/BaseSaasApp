// 법인 화면의 수납·지출 저장 → 임대인 화면의 입력 창으로 넘기고, 그 창을 닫으면 되돌아온다.
(function () {
  const TASK = "r3_corp_task", SCREEN = "r3_corp_screen", LINK = "r3_corp_link";
  const LABEL = { NONE: "결재 필요", DRAFT: "작성 중", REQUESTED: "결재 대기", APPROVED: "결재 완료", SELF: "대표 직접 지출", CONFIRMED: "결재 완료", REJECTED: "반려", CANCELLED: "취소", AMOUNT_CHANGED: "금액 변경(다시 결재)" };
  const OPEN = ["NONE", "REJECTED", "CANCELLED", "AMOUNT_CHANGED"];
  const save = window.send, open = window.show;
  window.send = async function (path, body) {
    const isExpense = path === "/api/expenses";
    if (!isExpense && path !== "/api/payments") return save(path, body);
    let link, task;
    try {
      link = await api("/api/rent3");
      if (!link.enabled || !link.branch) return save(path, body);
      if (isExpense) task = Object.assign({ type: "expense" }, body);
      else {
        const c = (await api("/api/contracts")).find((x) => x.id === body.contract_id);
        task = { type: "payment", room: c ? c.unit_no : "" };
      }
    } catch (e) { return save(path, body); }
    sessionStorage.setItem(TASK, JSON.stringify(task));
    sessionStorage.setItem(SCREEN, "입력");
    location.href = "/rent3_lessor/?branch=" + encodeURIComponent(link.branch);
  };
  // 결재 올리기: 지출 한 건의 내용을 보여 주고 결재를 요청하거나, 미리 받은 결재 건을 연결한다
  async function approvalForm(link) {
    const main = document.getElementById("main");
    let item;
    try { item = (await api("/api/expense-approvals")).items.find((i) => i.expense_id === link.expense_id); }
    catch (e) { main.innerHTML = "<p class=bad>" + esc(e) + "</p>"; return; }
    if (!item || !OPEN.includes(item.status)) { sessionStorage.removeItem(LINK); return open("지출"); }
    main.innerHTML = "<h4>지출 결재 올리기</h4><p class=ok>지출은 이미 저장됐습니다.</p>"
      + "<div class=card>" + esc(item.expense_date) + "<br><b>" + esc(item.title) + "</b><br>" + won(item.amount) + " · " + item.steps + "단계 결재</div>"
      + "<p><button class=act id=apSend>결재 요청</button> <button class=act id=apLater>나중에</button></p>"
      + "<p class=note>미리 받은 결재가 있으면 번호를 넣고 연결하세요. <input id=apNo type=number placeholder=\"결재 번호\"><button class=act id=apLink>연결</button></p>"
      + "<p class=note>본인이 올린 결재는 본인이 승인할 수 없습니다.</p><div id=msg></div>";
    const post = async (approvalId) => {
      try {
        await api("/api/expense-approvals", { method: "POST", body: JSON.stringify({ expense_id: item.expense_id, approval_id: approvalId }) });
        sessionStorage.removeItem(LINK);
        open("지출");
      } catch (e) { document.getElementById("msg").innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
    };
    document.getElementById("apSend").onclick = () => post(null);
    document.getElementById("apLink").onclick = () => { const n = Number(document.getElementById("apNo").value); if (n) post(n); };
    document.getElementById("apLater").onclick = () => { sessionStorage.removeItem(LINK); open("지출"); };
  }
  window.r3Approve = (expenseId) => approvalForm({ expense_id: expenseId });
  const expenseList = SCREENS["지출"];
  SCREENS["지출"] = async () => {
    const d = await api("/api/expense-approvals");
    const rows = d.items.map((i) => "<tr><td>" + esc(i.expense_date) + "</td><td>" + esc(i.title) + "</td><td class=n>" + won(i.amount) + "</td><td>"
      + esc(LABEL[i.status] || i.status) + (i.approval_id ? " <button class=act onclick=\"r3Review(" + i.approval_id + ")\">#" + i.approval_id + " 보기</button>" : "") + "</td><td>"
      + (OPEN.includes(i.status) ? "<button class=act data-eid=\"" + esc(i.expense_id) + "\" onclick=\"r3Approve(this.dataset.eid)\">결재 올리기</button>" : "") + "</td></tr>").join("");
    const head = rows ? "<h4>결재 대상 지출</h4><table><tr><th>일자</th><th>내용</th><th>금액</th><th>결재</th><th></th></tr>" + rows + "</table><h4>전체 지출</h4>" : "";
    return head + await expenseList();
  };
  // 결재 확인: 내용과 증빙을 보고 비밀번호를 다시 넣어 승인하거나 반려한다
  async function reviewScreen(id) {
    const main = document.getElementById("main");
    let r;
    try { r = await api("/api/expense-approvals/review/" + id); }
    catch (e) { main.innerHTML = "<p class=bad>" + esc(e) + "</p>"; return; }
    const x = r.expense;
    main.innerHTML = "<h4>결재 확인 #" + r.id + "</h4>"
      + "<div class=card><b>" + esc(r.title) + "</b><br>" + won(r.amount) + (x ? "<br>지출일 " + esc(x.expense_date) + (x.vendor ? " · " + esc(x.vendor) : "") + (x.paid ? " · 이미 지출됨" : " (지급 예정) · 지급 전") : "")
      + "<br>요청 " + esc(r.requester) + " · " + esc(LABEL[r.status] || r.status) + (r.status === "REQUESTED" ? " (" + r.step + "/" + r.steps + "단계)" : "")
      + (r.reject_reason ? "<br>반려 사유: " + esc(r.reject_reason) : "") + "</div>"
      + (x && x.amount !== r.amount ? "<p class=bad>지출 금액(" + won(x.amount) + ")이 결재 금액과 다릅니다.</p>" : "")
      + "<p>" + (r.files.length ? r.files.map((f) => "<button class=act data-f=" + f.id + ">📎 " + esc(f.filename) + "</button>").join("") : "<span class=warn>첨부된 증빙이 없습니다.</span>") + "</p>"
      + (r.can_decide ? "<p><input id=apPw type=password placeholder=\"비밀번호 다시 입력\" autocomplete=current-password> <input id=apWhy placeholder=\"반려 사유(반려할 때 필수)\"></p><p><button class=act id=apYes>승인</button> <button class=act id=apNope>반려</button></p>"
        : "<p class=note>" + (r.status === "REQUESTED" ? "승인할 사람: " + esc(r.approvers.join(", ") || "없음 — 요청자가 아닌 승인 권한자 계정이 필요합니다") : "처리할 내용이 없습니다.") + "</p>")
      + "<div id=msg></div>";
    main.querySelectorAll("[data-f]").forEach((b) => b.onclick = async () => {
      const res = await fetch(U("/api/expense-approvals/file/" + b.dataset.f), { headers: { Authorization: "Bearer " + T } });
      if (!res.ok) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = b.textContent.replace("📎 ", "");
      a.click();
    });
    const decide = async (approve) => {
      try {
        await api("/api/expense-approvals/review/" + id, { method: "POST", body: JSON.stringify({ password: document.getElementById("apPw").value, approve, reason: document.getElementById("apWhy").value }) });
        history.replaceState({}, "", location.pathname);
        reviewScreen(id);
      } catch (e) { document.getElementById("msg").innerHTML = "<p class=bad>" + esc(e) + "</p>"; }
    };
    if (r.can_decide) {
      document.getElementById("apYes").onclick = () => decide(true);
      document.getElementById("apNope").onclick = () => decide(false);
    }
  }
  window.r3Review = reviewScreen;
  // 사용자 관리: 건물 설정에서 체크한 역할만 고를 수 있고, 아직 계정이 없는 역할을 알려 준다
  const userScreen = SCREENS["사용자 관리"];
  SCREENS["사용자 관리"] = async () => {
    const [html, m] = await Promise.all([userScreen(), api("/api/member-roles")]);
    if (!m.checked.length) return "<p class=note>건물 정보 ▸ 법인 구성원을 체크하면 필요한 역할만 만들 수 있습니다.</p>" + html;
    const box = document.createElement("div");
    box.innerHTML = html;
    box.querySelectorAll("select[id=nr] option, select[id^=r_] option").forEach((o) => { if (!m.checked.includes(o.textContent) && !o.selected) o.remove(); });
    box.querySelectorAll("#nr option").forEach((o) => { if (!m.checked.includes(o.textContent)) o.remove(); });
    return (m.missing.length ? "<p class=warn>아직 계정이 없는 구성원: <b>" + esc(m.missing.join(", ")) + "</b> — 아래 '새 사용자'에서 만들어 초대해 주세요.</p>" : "") + box.innerHTML;
  };
  const act = window.apAct;
  window.apAct = (id, what) => (what === "approve" || what === "reject" ? reviewScreen(id) : act(id, what));
  window.show = function (name, forced) {          // 돌아오면 결재 창이나 입력 화면을 연다
    const asked = Number(new URLSearchParams(location.search).get("approval") || 0);
    if (asked && ME && !ME.must_change) {
      history.replaceState({}, "", location.pathname);
      document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.textContent === "결재"));
      return reviewScreen(asked);
    }
    const link = JSON.parse(sessionStorage.getItem(LINK) || "null");
    if (link && ME && !ME.must_change) {
      sessionStorage.removeItem(SCREEN);
      document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("on", b.textContent === "지출"));
      if (!link.approval_id) return approvalForm(link);
      sessionStorage.removeItem(LINK);             // 미리 받은 결재는 바로 연결한다
      return api("/api/expense-approvals", { method: "POST", body: JSON.stringify(link) })
        .then(() => open("지출"), async (e) => { await open("지출"); alert(e); });
    }
    const back = sessionStorage.getItem(SCREEN);
    if (back && ME && !ME.must_change) { sessionStorage.removeItem(SCREEN); name = back; }
    return open(name, forced);
  };
})();
