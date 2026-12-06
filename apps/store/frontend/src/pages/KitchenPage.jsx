import React, { useState, useEffect } from 'react';
import { ChefHat, RefreshCw, Clock, CheckCircle2, Flame, ExternalLink } from 'lucide-react';

export default function KitchenPage({ isDedicated = false }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [kdsState, setKdsState] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('mqnet_store_kds_status') || '{}');
    } catch {
      return {};
    }
  });

  const apiBase = window.location.pathname.toLowerCase().startsWith('/store') ? '/api/store' : '';

  const fetchOrders = async () => {
    try {
      const res = await fetch(`${apiBase}/api/orders/`);
      if (!res.ok) return;
      const data = await res.json();
      setOrders(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('주방 주문 목록 조회 실패:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
    const timer = setInterval(fetchOrders, 4000);
    return () => clearInterval(timer);
  }, []);

  const updateCookStatus = (orderId, nextStatus) => {
    setKdsState((prev) => {
      const updated = { ...prev, [orderId]: nextStatus };
      try {
        localStorage.setItem('mqnet_store_kds_status', JSON.stringify(updated));
      } catch (_) {}
      return updated;
    });
  };

  const parseItems = (order) => {
    if (Array.isArray(order.items)) return order.items;
    if (typeof order.items_json === 'string') {
      try {
        const parsed = JSON.parse(order.items_json);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  const formatTime = (iso) => {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return iso;
    }
  };

  const statusMeta = {
    WAITING: { label: '조리 대기', color: '#fbbf24', bg: 'rgba(251, 191, 36, 0.14)', border: '#fbbf24' },
    COOKING: { label: '조리 중 🔥', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.14)', border: '#38bdf8' },
    DONE: { label: '조리 완료 ✅', color: '#34d399', bg: 'rgba(52, 211, 153, 0.14)', border: '#34d399' },
  };

  return (
    <div>
      <div
        className="glass-card"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem',
          background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(239, 68, 68, 0.14))',
        }}
      >
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <ChefHat color="#fbbf24" /> 주방 실시간 주문 화면 (Kitchen KDS)
          </h2>
          <p style={{ color: 'var(--text-muted)', marginTop: '4px', marginBottom: 0 }}>
            카운터 POS에서 접수된 주문이 4초마다 자동 갱신됩니다. 조리 상태를 터치해 진행하세요.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            onClick={fetchOrders}
            className="btn-primary"
            style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid var(--border-color)' }}
          >
            <RefreshCw size={15} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
            새로고침
          </button>
          {!isDedicated && (
            <a
              href="./?view=kitchen"
              target="_blank"
              rel="noreferrer"
              className="btn-primary"
              style={{
                background: 'rgba(251, 191, 36, 0.16)',
                border: '1px solid #fbbf24',
                color: '#fbbf24',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <ExternalLink size={14} style={{ marginRight: '5px' }} />
              주방 전용창 열기
            </a>
          )}
        </div>
      </div>

      {loading ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
          주문 내역을 불러오는 중...
        </div>
      ) : orders.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>
          현재 접수된 주문이 없습니다. 카운터 POS에서 주문을 등록하면 이곳에 실시간 표시됩니다.
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '1rem',
          }}
        >
          {orders.map((order) => {
            const st = kdsState[order.id] || 'WAITING';
            const meta = statusMeta[st] || statusMeta.WAITING;
            const items = parseItems(order);

            return (
              <div
                key={order.id}
                className="glass-card"
                style={{
                  borderTop: `4px solid ${meta.border}`,
                  opacity: st === 'DONE' ? 0.65 : 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <strong style={{ fontSize: '0.95rem', color: '#f8fafc' }}>{order.order_number}</strong>
                    <span
                      style={{
                        padding: '3px 10px',
                        borderRadius: '999px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: meta.color,
                        background: meta.bg,
                        border: `1px solid ${meta.border}`,
                      }}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Clock size={13} />
                    <span>{formatTime(order.created_at)}</span>
                    <span>·</span>
                    <span>{order.payment_method || 'CARD'}</span>
                  </div>

                  <div
                    style={{
                      background: 'var(--bg-secondary)',
                      borderRadius: '8px',
                      padding: '0.75rem',
                      marginBottom: '0.85rem',
                    }}
                  >
                    {items.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>상세 품목 정보 없음</div>
                    ) : (
                      items.map((it, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            padding: '0.35rem 0',
                            borderBottom: idx < items.length - 1 ? '1px dashed rgba(255,255,255,0.08)' : 'none',
                            fontSize: '0.95rem',
                          }}
                        >
                          <span style={{ fontWeight: 600 }}>{it.product_name || it.name}</span>
                          <span style={{ color: '#fbbf24', fontWeight: 700 }}>× {it.quantity}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', marginBottom: '0.75rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>결제금액</span>
                    <strong>{Number(order.total_amount || 0).toLocaleString()}원</strong>
                  </div>

                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button
                      onClick={() => updateCookStatus(order.id, 'COOKING')}
                      className="btn-primary"
                      style={{
                        flex: 1,
                        padding: '0.5rem',
                        fontSize: '0.82rem',
                        background: st === 'COOKING' ? '#0284c7' : 'rgba(56, 189, 248, 0.16)',
                        border: '1px solid #38bdf8',
                        color: '#e0f2fe',
                      }}
                    >
                      <Flame size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                      조리 시작
                    </button>
                    <button
                      onClick={() => updateCookStatus(order.id, 'DONE')}
                      className="btn-primary"
                      style={{
                        flex: 1,
                        padding: '0.5rem',
                        fontSize: '0.82rem',
                        background: st === 'DONE' ? '#059669' : 'rgba(52, 211, 153, 0.16)',
                        border: '1px solid #34d399',
                        color: '#d1fae5',
                      }}
                    >
                      <CheckCircle2 size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                      조리 완료
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
