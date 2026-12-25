// 법인 화면의 수납·지출 저장 → 임대인 화면의 입력 창으로 넘기고, 그 창을 닫으면 되돌아온다.
(function () {
  const TASK = "r3_corp_task", SCREEN = "r3_corp_screen", LINK = "r3_corp_link";
  const LABEL = { NONE: "결재 필요", DRAFT: "작성 중", REQUESTED: "결재 대기", APPROVED: "승인(확정 전)", CONFIRMED: "결재 완료", REJECTED: "반려", CANCELLED: "취소", AMOUNT_CHANGED: "금액 변경(다시 결재)" };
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
      + esc(LABEL[i.status] || i.status) + (i.approval_id ? " #" + i.approval_id : "") + "</td><td>"
      + (OPEN.includes(i.status) ? "<button class=act data-eid=\"" + esc(i.expense_id) + "\" onclick=\"r3Approve(this.dataset.eid)\">결재 올리기</button>" : "") + "</td></tr>").join("");
    const head = rows ? "<h4>결재 대상 지출</h4><table><tr><th>일자</th><th>내용</th><th>금액</th><th>결재</th><th></th></tr>" + rows + "</table><h4>전체 지출</h4>" : "";
    return head + await expenseList();
  };
  window.show = function (name, forced) {          // 돌아오면 결재 창이나 입력 화면을 연다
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
