import React, { useState, useEffect, useMemo } from 'react';
import {
  ShoppingCart,
  Trash2,
  CreditCard,
  CheckCircle2,
  Info,
  X,
  ChefHat,
  Utensils,
  RefreshCw,
  Receipt,
} from 'lucide-react';

const TABLE_LIST = [
  '테이블 1',
  '테이블 2',
  '테이블 3',
  '테이블 4',
  '테이블 5',
  '테이블 6',
  '테이블 7',
  '테이블 8',
  '포장/카운터',
];

const PG_PROVIDERS = [
  { id: '토스페이먼츠', label: '토스페이먼츠 (Toss Payments)' },
  { id: 'KG이니시스', label: 'KG이니시스 (INICIS)' },
  { id: '나이스페이', label: '나이스페이 (NICEPAY)' },
];

export default function PosPage({ onOpenKitchen }) {
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [selectedTable, setSelectedTable] = useState('테이블 1');
  const [cart, setCart] = useState([]);
  const [paymentMethod, setPaymentMethod] = useState('CARD');
  const [pgProvider, setPgProvider] = useState('토스페이먼츠');
  const [msg, setMsg] = useState('');
  const [pgModal, setPgModal] = useState(null);
  const [paying, setPaying] = useState(false);

  const apiBase = window.location.pathname.toLowerCase().startsWith('/store') ? '/api/store' : '';

  const fetchProducts = () => {
    fetch(`${apiBase}/api/inventory/products`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setProducts(Array.isArray(data) ? data : []))
      .catch((err) => {
        console.error(err);
        setProducts([]);
      });
  };

  const fetchOrders = () => {
    fetch(`${apiBase}/api/orders/`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setOrders(Array.isArray(data) ? data : []))
      .catch((err) => console.error(err));
  };

  useEffect(() => {
    fetchProducts();
    fetchOrders();
    const timer = setInterval(fetchOrders, 5000);
    return () => clearInterval(timer);
  }, []);

  // 테이블별 미결제(UNPAID) 주문 집계
  const tableSummaryMap = useMemo(() => {
    const map = {};
    TABLE_LIST.forEach((t) => {
      map[t] = { orders: [], totalAmount: 0, itemCount: 0 };
    });
    orders.forEach((o) => {
      const pStatus = String(o.payment_status || 'UNPAID').toUpperCase();
      if (pStatus === 'PAID') return;
      const tName = o.table_name || '테이블 1';
      if (!map[tName]) {
        map[tName] = { orders: [], totalAmount: 0, itemCount: 0 };
      }
      map[tName].orders.push(o);
      map[tName].totalAmount += Number(o.total_amount || 0);
      const cnt = Array.isArray(o.items)
        ? o.items.reduce((acc, it) => acc + Number(it.quantity || 0), 0)
        : 1;
      map[tName].itemCount += cnt;
    });
    return map;
  }, [orders]);

  const currentTableData = tableSummaryMap[selectedTable] || { orders: [], totalAmount: 0, itemCount: 0 };

  const addToCart = (product) => {
    setCart((prev) => {
      const existing = prev.find((item) => item.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { id: product.id, name: product.name, price: product.price, quantity: 1 }];
    });
  };

  const removeFromCart = (id) => {
    setCart((prev) => prev.filter((item) => item.id !== id));
  };

  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  // 1) 선택된 테이블로 주문 접수 (주방으로 즉시 전송, 미결제 상태로 테이블에 누적)
  const handleSubmitTableOrder = async () => {
    if (cart.length === 0) {
      setMsg('추가할 상품을 먼저 선택해 주세요.');
      return;
    }
    try {
      const payload = {
        table_name: selectedTable,
        payment_method: paymentMethod,
        payment_status: 'UNPAID',
        items: cart.map((c) => ({ product_name: c.name, quantity: c.quantity, price: c.price })),
      };
      const res = await fetch(`${apiBase}/api/orders/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setMsg(`🍳 [${selectedTable}] 주문 접수 완료! (${data.order_number}) — 주방 화면에 즉시 전달되었습니다.`);
        setCart([]);
        fetchOrders();
        fetchProducts();
      } else {
        setMsg(`[오류] ${data.detail || '주문 접수 실패'}`);
      }
    } catch (err) {
      setMsg('주문 전송 중 오류가 발생했습니다.');
    }
  };

  // 2) 선택된 테이블 누적 주문 내역으로 PG 결제 모달 열기
  const handleOpenPgPayment = () => {
    if (currentTableData.orders.length === 0) {
      setMsg(`[${selectedTable}]에 결제할 주문 내역이 없습니다. 먼저 주문을 접수해 주세요.`);
      return;
    }
    const mergedItems = [];
    currentTableData.orders.forEach((ord) => {
      (ord.items || []).forEach((it) => {
        mergedItems.push({
          key: `${ord.id}_${it.id}`,
          orderNumber: ord.order_number,
          name: it.product_name,
          quantity: it.quantity,
          price: it.price,
        });
      });
    });

    setPgModal({
      tableName: selectedTable,
      orders: currentTableData.orders,
      items: mergedItems,
      totalAmount: currentTableData.totalAmount,
      openedAt: new Date().toLocaleString('ko-KR'),
    });
  };

  // 3) PG 테스트 결제 확정 (테이블 정산 완료)
  const handleConfirmPgPayment = async () => {
    if (!pgModal) return;
    setPaying(true);
    try {
      const res = await fetch(`${apiBase}/api/orders/table/${encodeURIComponent(pgModal.tableName)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payment_method: paymentMethod, pg_provider: pgProvider }),
      });
      const data = await res.json();
      if (res.ok) {
        setMsg(`✅ ${data.message}`);
        setPgModal(null);
        fetchOrders();
      } else {
        setMsg(`[결제 오류] ${data.detail || '테이블 정산 실패'}`);
      }
    } catch (err) {
      setMsg('결제 처리 중 네트워크 오류가 발생했습니다.');
    } finally {
      setPaying(false);
    }
  };

  const cookBadge = (st) => {
    const up = String(st || 'WAITING').toUpperCase();
    if (up === 'COOKING') return { text: '🔥 조리 중', color: '#38bdf8' };
    if (up === 'READY') return { text: '🔔 조리 완료', color: '#34d399' };
    if (up === 'PICKED_UP') return { text: '✔ 서빙 완료', color: '#94a3b8' };
    return { text: '⏳ 접수됨', color: '#fbbf24' };
  };

  return (
    <div>
      {/* 1. 상단 테이블 현황 보드 */}
      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Utensils color="#fbbf24" size={22} /> 카운터 테이블 주문 현황 & PG 결제
            </h2>
            <p style={{ color: 'var(--text-muted)', margin: '4px 0 0', fontSize: '0.88rem' }}>
              테이블을 선택해 누적 주문 내역을 확인하고, 하단 <strong>[PG 결제하기]</strong> 버튼으로 정산하세요.
            </p>
          </div>
          <button
            onClick={fetchOrders}
            className="btn-primary"
            style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid var(--border-color)', padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          >
            <RefreshCw size={14} style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            현황 새로고침
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))',
            gap: '0.65rem',
          }}
        >
          {TABLE_LIST.map((tName) => {
            const info = tableSummaryMap[tName] || { orders: [], totalAmount: 0 };
            const isSelected = selectedTable === tName;
            const hasUnpaid = info.orders.length > 0;
            return (
              <button
                key={tName}
                type="button"
                onClick={() => setSelectedTable(tName)}
                style={{
                  textAlign: 'left',
                  padding: '0.8rem 0.9rem',
                  borderRadius: '12px',
                  cursor: 'pointer',
                  border: isSelected
                    ? '2px solid #38bdf8'
                    : hasUnpaid
                    ? '1.5px solid rgba(251, 191, 36, 0.55)'
                    : '1px solid rgba(148, 163, 184, 0.2)',
                  background: isSelected
                    ? 'rgba(56, 189, 248, 0.2)'
                    : hasUnpaid
                    ? 'rgba(251, 191, 36, 0.1)'
                    : 'rgba(15, 23, 42, 0.55)',
                  color: '#f8fafc',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <strong style={{ fontSize: '0.92rem' }}>{tName}</strong>
                  {hasUnpaid && (
                    <span
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        padding: '2px 6px',
                        borderRadius: '999px',
                        background: '#f59e0b',
                        color: '#0f172a',
                      }}
                    >
                      {info.orders.length}건
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.88rem', fontWeight: 700, color: hasUnpaid ? '#fbbf24' : '#64748b' }}>
                  {hasUnpaid ? `${info.totalAmount.toLocaleString()}원` : '빈 테이블'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {msg && (
        <div className="glass-card" style={{ borderLeft: '4px solid var(--accent-amber)', color: '#fbbf24' }}>
          {msg}
        </div>
      )}

      {/* 2. 하단 2단: 왼쪽 메뉴 추가 주문 / 오른쪽 선택 테이블 주문내역 & PG 결제 */}
      <div className="grid-2">
        {/* 왼쪽: 상품 목록 + 장바구니 추가 */}
        <div className="glass-card">
          <h3 style={{ marginBottom: '0.8rem' }}>
            🍽️ 메뉴 선택 <span style={{ fontSize: '0.85rem', color: '#38bdf8' }}>({selectedTable}에 추가)</span>
          </h3>
          <div className="grid-products">
            {products.map((p) => (
              <div key={p.id} className="product-card" onClick={() => addToCart(p)}>
                <div style={{ fontWeight: 'bold', fontSize: '0.98rem' }}>{p.name}</div>
                <div style={{ color: 'var(--accent-amber)', fontWeight: '600', marginTop: '4px' }}>
                  {p.price.toLocaleString()}원
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  재고: {p.stock_quantity}개
                </div>
              </div>
            ))}
          </div>

          {/* 선택 중인 장바구니 */}
          <div style={{ marginTop: '1.2rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <ShoppingCart size={16} /> {selectedTable} 신규 주문 담기
              </strong>
              <strong style={{ color: '#38bdf8' }}>{cartTotal.toLocaleString()}원</strong>
            </div>

            {cart.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', padding: '0.6rem 0' }}>
                위 메뉴를 눌러 주문을 담은 뒤 [주방으로 주문 접수]를 누르세요.
              </div>
            ) : (
              <div style={{ marginBottom: '0.8rem' }}>
                {cart.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.35rem 0',
                      borderBottom: '1px dashed rgba(255,255,255,0.08)',
                      fontSize: '0.9rem',
                    }}
                  >
                    <span>{item.name} × {item.quantity}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                      <span>{(item.price * item.quantity).toLocaleString()}원</span>
                      <button
                        onClick={() => removeFromCart(item.id)}
                        style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer' }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={handleSubmitTableOrder}
              disabled={cart.length === 0}
              className="btn-primary"
              style={{
                width: '100%',
                background: cart.length > 0 ? '#0284c7' : 'rgba(100,116,139,0.3)',
                cursor: cart.length > 0 ? 'pointer' : 'not-allowed',
              }}
            >
              <ChefHat size={17} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
              {selectedTable} 주문 접수 (주방 전송)
            </button>
          </div>
        </div>

        {/* 오른쪽: 선택된 테이블의 누적 주문 내역 & PG 결제 */}
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem' }}>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Receipt color="#38bdf8" size={20} /> {selectedTable} 주문 내역
              </h3>
              <span style={{ fontSize: '0.82rem', color: '#fbbf24', fontWeight: 700 }}>
                미결제 {currentTableData.orders.length}건
              </span>
            </div>

            <div style={{ minHeight: '220px', maxHeight: '360px', overflowY: 'auto', marginBottom: '1rem' }}>
              {currentTableData.orders.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '3.5rem 1rem' }}>
                  {selectedTable}에 현재 주문된 내역이 없습니다.
                </div>
              ) : (
                currentTableData.orders.map((ord) => {
                  const cb = cookBadge(ord.status);
                  return (
                    <div
                      key={ord.id}
                      style={{
                        background: 'var(--bg-secondary)',
                        border: '1px solid rgba(148,163,184,0.18)',
                        borderRadius: '10px',
                        padding: '0.75rem 0.9rem',
                        marginBottom: '0.65rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem', fontSize: '0.8rem' }}>
                        <strong style={{ color: '#cbd5e1' }}>{ord.order_number}</strong>
                        <span style={{ color: cb.color, fontWeight: 700 }}>{cb.text}</span>
                      </div>
                      {(ord.items || []).map((it) => (
                        <div
                          key={it.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '0.9rem',
                            padding: '0.2rem 0',
                          }}
                        >
                          <span>{it.product_name} × {it.quantity}</span>
                          <span>{(it.price * it.quantity).toLocaleString()}원</span>
                        </div>
                      ))}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <div style={{ borderTop: '2px dashed var(--border-color)', paddingTop: '0.9rem', marginBottom: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.3rem', fontWeight: 800, marginBottom: '0.75rem' }}>
                <span>{selectedTable} 총 결제금액</span>
                <span style={{ color: 'var(--accent-amber)' }}>
                  {currentTableData.totalAmount.toLocaleString()}원
                </span>
              </div>

              <div style={{ display: 'flex', gap: '0.45rem', marginBottom: '0.85rem' }}>
                {[
                  { id: 'CARD', label: '💳 카드(PG)' },
                  { id: 'EASY_PAY', label: '📱 간편결제' },
                  { id: 'CASH', label: '💵 현금' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    style={{
                      flex: 1,
                      padding: '0.48rem',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      border: paymentMethod === m.id ? '1.5px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                      background: paymentMethod === m.id ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.5)',
                      color: '#f8fafc',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={handleOpenPgPayment}
              disabled={currentTableData.orders.length === 0}
              className="btn-primary"
              style={{
                width: '100%',
                padding: '0.9rem',
                fontSize: '1rem',
                fontWeight: 800,
                background: currentTableData.orders.length > 0 ? 'linear-gradient(135deg, #f59e0b, #ea580c)' : 'rgba(100,116,139,0.3)',
                cursor: currentTableData.orders.length > 0 ? 'pointer' : 'not-allowed',
              }}
            >
              <CreditCard size={18} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
              {selectedTable} PG 결제하기 ({currentTableData.totalAmount.toLocaleString()}원)
            </button>
          </div>
        </div>
      </div>

      {/* PG 결제대행사 연동 & 테이블 최종 정산 모달 */}
      {pgModal && (
        <div
          onClick={() => setPgModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.8)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 9999,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '500px',
              background: '#0f172a',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              borderRadius: '18px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.7)',
              overflow: 'hidden',
              color: '#f8fafc',
            }}
          >
            <div
              style={{
                padding: '1.1rem 1.4rem',
                background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.22), rgba(56, 189, 248, 0.16))',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '1.05rem' }}>
                <CreditCard color="#fbbf24" size={20} />
                <span>{pgModal.tableName} — PG 결제 연결</span>
              </div>
              <button
                onClick={() => setPgModal(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.3rem 1.4rem' }}>
              <div style={{ fontSize: '0.84rem', color: '#94a3b8', marginBottom: '0.85rem' }}>
                대상: <strong style={{ color: '#38bdf8' }}>{pgModal.tableName}</strong> ({pgModal.orders.length}건 통합 정산) · {pgModal.openedAt}
              </div>

              {/* PG사 선택 */}
              <div style={{ marginBottom: '0.9rem' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '0.35rem', fontWeight: 700 }}>
                  연동할 결제대행사(PG) 선택
                </label>
                <select
                  value={pgProvider}
                  onChange={(e) => setPgProvider(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    borderRadius: '10px',
                    background: '#1e293b',
                    border: '1px solid rgba(148,163,184,0.35)',
                    color: '#f8fafc',
                    fontSize: '0.9rem',
                  }}
                >
                  {PG_PROVIDERS.map((pg) => (
                    <option key={pg.id} value={pg.id}>{pg.label}</option>
                  ))}
                </select>
              </div>

              {/* 통합 주문 내역 */}
              <div
                style={{
                  background: 'rgba(30, 41, 59, 0.75)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  borderRadius: '12px',
                  padding: '0.85rem 1rem',
                  marginBottom: '1rem',
                  maxHeight: '200px',
                  overflowY: 'auto',
                }}
              >
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#cbd5e1', marginBottom: '0.5rem' }}>
                  🧾 {pgModal.tableName} 전체 주문 내역
                </div>
                {pgModal.items.map((item) => (
                  <div
                    key={item.key}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '0.3rem 0',
                      borderBottom: '1px dashed rgba(255,255,255,0.08)',
                      fontSize: '0.9rem',
                    }}
                  >
                    <span>{item.name} × {item.quantity}</span>
                    <strong>{(item.price * item.quantity).toLocaleString()}원</strong>
                  </div>
                ))}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    paddingTop: '0.65rem',
                    marginTop: '0.25rem',
                    fontSize: '1.15rem',
                    fontWeight: 800,
                  }}
                >
                  <span>최종 결제금액</span>
                  <span style={{ color: '#fbbf24' }}>{pgModal.totalAmount.toLocaleString()}원</span>
                </div>
              </div>

              {/* PG 계약 안내문 */}
              <div
                style={{
                  background: 'rgba(251, 191, 36, 0.12)',
                  border: '1px solid rgba(251, 191, 36, 0.45)',
                  borderRadius: '12px',
                  padding: '0.85rem 1rem',
                  marginBottom: '1.15rem',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start',
                  fontSize: '0.84rem',
                  lineHeight: 1.55,
                  color: '#fef3c7',
                }}
              >
                <Info size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong style={{ color: '#fbbf24', display: 'block', marginBottom: '2px' }}>
                    결제대행사(PG) 계약 후 실결제 창 완성 안내
                  </strong>
                  선택하신 <strong>{pgProvider}</strong> 등 결제대행사(PG)와 가맹점 계약 및 API 키 연동을 완료하면 이 단계에서 실제 카드/간편결제 PG 창이 호출됩니다.
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.6rem' }}>
                <button
                  disabled={paying}
                  onClick={handleConfirmPgPayment}
                  className="btn-primary"
                  style={{
                    flex: 1.3,
                    background: 'linear-gradient(135deg, #059669, #10b981)',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <CheckCircle2 size={17} />
                  {paying ? '정산 처리 중...' : '테스트 결제 완료 (테이블 정산)'}
                </button>
                <button
                  onClick={() => setPgModal(null)}
                  className="btn-primary"
                  style={{ flex: 0.7, background: 'rgba(100,116,139,0.3)' }}
                >
                  취소
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
