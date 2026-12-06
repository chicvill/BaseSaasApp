import React, { useState, useEffect } from 'react';
import { ShoppingCart, Plus, Trash2, CreditCard, CheckCircle2, Info, X, ChefHat } from 'lucide-react';

export default function PosPage({ onOpenKitchen }) {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]);
  const [paymentMethod, setPaymentMethod] = useState('CARD');
  const [msg, setMsg] = useState('');
  const [receiptModal, setReceiptModal] = useState(null);

  const apiBase = window.location.pathname.toLowerCase().startsWith('/store') ? '/api/store' : '';

  useEffect(() => {
    fetch(`${apiBase}/api/inventory/products`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setProducts(Array.isArray(data) ? data : []))
      .catch((err) => { console.error(err); setProducts([]); });
  }, []);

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

  const totalAmount = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const handleCheckout = async () => {
    if (cart.length === 0) {
      setMsg("장바구니가 비어 있습니다.");
      return;
    }
    try {
      const payload = {
        payment_method: paymentMethod,
        items: cart.map((c) => ({ product_name: c.name, quantity: c.quantity, price: c.price }))
      };
      const res = await fetch(`${apiBase}/api/orders/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        const snapshotItems = [...cart];
        const snapshotTotal = totalAmount;
        setMsg(`[성공] 결제 완료! 주문번호: ${data.order_number} (${snapshotTotal.toLocaleString()}원)`);
        setReceiptModal({
          orderNumber: data.order_number,
          items: snapshotItems,
          totalAmount: snapshotTotal,
          paymentMethod,
          createdAt: new Date().toLocaleString('ko-KR'),
        });
        setCart([]);
      } else {
        setMsg(`[오류] 결제 처리 실패`);
      }
    } catch (err) {
      setMsg("주문 전송 중 오류 발생");
    }
  };

  return (
    <div>
      <div className="glass-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2>카운터 POS 주문 결제</h2>
          <p style={{ color: 'var(--text-muted)' }}>상품을 터치하여 장바구니에 담고 결제를 진행하세요.</p>
        </div>
      </div>

      {msg && (
        <div className="glass-card" style={{ borderLeft: '4px solid var(--accent-amber)', color: '#fbbf24' }}>
          {msg}
        </div>
      )}

      <div className="grid-2">
        <div className="glass-card">
          <h3 style={{ marginBottom: '1rem' }}>상품 목록</h3>
          <div className="grid-products">
            {products.map((p) => (
              <div key={p.id} className="product-card" onClick={() => addToCart(p)}>
                <div style={{ fontWeight: 'bold', fontSize: '1rem' }}>{p.name}</div>
                <div style={{ color: 'var(--accent-amber)', fontWeight: '600', marginTop: '4px' }}>
                  {p.price.toLocaleString()}원
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  재고: {p.stock_quantity}개
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShoppingCart /> 장바구니
          </h3>
          <div style={{ margin: '1rem 0', minHeight: '180px' }}>
            {cart.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', textAlign: 'center', paddingTop: '3rem' }}>
                선택된 상품이 없습니다.
              </div>
            ) : (
              cart.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderBottom: '1px solid var(--border-color)',
                    padding: '0.6rem 0'
                  }}
                >
                  <div>
                    <strong>{item.name}</strong> x {item.quantity}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <span>{(item.price * item.quantity).toLocaleString()}원</span>
                    <button
                      onClick={() => removeFromCart(item.id)}
                      style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer' }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div style={{ borderTop: '2px dashed var(--border-color)', paddingTop: '1rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.25rem', fontWeight: 'bold' }}>
              <span>총 결제금액</span>
              <span style={{ color: 'var(--accent-amber)' }}>{totalAmount.toLocaleString()}원</span>
            </div>
          </div>

          <button onClick={handleCheckout} className="btn-primary" style={{ width: '100%' }}>
            <CreditCard size={18} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
            결제 완료 (영수증 출력)
          </button>
        </div>
      </div>

      {/* 주문 내역 & 결제대행사(PG) 연동 안내 모달 */}
      {receiptModal && (
        <div
          onClick={() => setReceiptModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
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
              maxWidth: '480px',
              background: '#0f172a',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              borderRadius: '18px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
              overflow: 'hidden',
              color: '#f8fafc',
            }}
          >
            <div
              style={{
                padding: '1.15rem 1.4rem',
                background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(56, 189, 248, 0.16))',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '1.05rem' }}>
                <CheckCircle2 color="#34d399" size={20} />
                <span>주문 접수 및 결제 안내</span>
              </div>
              <button
                onClick={() => setReceiptModal(null)}
                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                title="닫기"
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.35rem 1.4rem' }}>
              <div style={{ fontSize: '0.85rem', color: '#94a3b8', marginBottom: '0.9rem' }}>
                <div>주문번호: <strong style={{ color: '#38bdf8' }}>{receiptModal.orderNumber}</strong></div>
                <div>주문시각: {receiptModal.createdAt} · 결제수단: {receiptModal.paymentMethod}</div>
              </div>

              <div
                style={{
                  background: 'rgba(30, 41, 59, 0.75)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  borderRadius: '12px',
                  padding: '0.9rem 1rem',
                  marginBottom: '1rem',
                }}
              >
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#cbd5e1', marginBottom: '0.6rem' }}>
                  🧾 주문 내역
                </div>
                {receiptModal.items.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '0.35rem 0',
                      borderBottom: '1px dashed rgba(255,255,255,0.08)',
                      fontSize: '0.92rem',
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
                    paddingTop: '0.7rem',
                    marginTop: '0.3rem',
                    fontSize: '1.1rem',
                    fontWeight: 800,
                  }}
                >
                  <span>총 결제금액</span>
                  <span style={{ color: '#fbbf24' }}>{receiptModal.totalAmount.toLocaleString()}원</span>
                </div>
              </div>

              <div
                style={{
                  background: 'rgba(251, 191, 36, 0.12)',
                  border: '1px solid rgba(251, 191, 36, 0.45)',
                  borderRadius: '12px',
                  padding: '0.9rem 1rem',
                  marginBottom: '1.2rem',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start',
                  fontSize: '0.85rem',
                  lineHeight: 1.55,
                  color: '#fef3c7',
                }}
              >
                <Info size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong style={{ color: '#fbbf24', display: 'block', marginBottom: '2px' }}>
                    결제대행사(PG) 연동 안내
                  </strong>
                  현재 주문 내역은 정상 접수되었으며, <strong>토스페이먼츠·KG이니시스 등 결제대행사(PG)와 가맹점 계약 및 API 키 연동 후 실제 결제 창이 완성</strong>됩니다.
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.6rem' }}>
                <button
                  onClick={() => {
                    setReceiptModal(null);
                    if (onOpenKitchen) {
                      onOpenKitchen();
                    } else {
                      window.open('./?view=kitchen', '_blank', 'noopener');
                    }
                  }}
                  className="btn-primary"
                  style={{
                    flex: 1,
                    background: 'rgba(56, 189, 248, 0.2)',
                    border: '1px solid #38bdf8',
                    color: '#e0f2fe',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <ChefHat size={16} />
                  주방 주문 화면 보기
                </button>
                <button
                  onClick={() => setReceiptModal(null)}
                  className="btn-primary"
                  style={{ flex: 1 }}
                >
                  확인 / 닫기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
