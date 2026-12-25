// 법인 화면의 수납·지출 저장 → 임대인 화면의 입력 창으로 넘기고, 그 창을 닫으면 되돌아온다.
(function () {
  const TASK = "r3_corp_task", SCREEN = "r3_corp_screen";
  const save = window.send, open = window.show;
  window.send = async function (path, body) {
    const isExpense = path === "/api/expenses" && !body.approval_id;   // 결재를 거친 지출은 법인 장부에 바로 저장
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
  window.show = function (name, forced) {          // 돌아오면 입력 화면을 다시 연다
    const back = sessionStorage.getItem(SCREEN);
    if (back && ME && !ME.must_change) { sessionStorage.removeItem(SCREEN); name = back; }
    return open(name, forced);
  };
})();
