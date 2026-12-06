import React, { useState, useEffect, useRef } from 'react';
import { BellRing, Clock, Volume2, VolumeX, Tv } from 'lucide-react';

function shortCallNo(orderNumber) {
  if (!orderNumber) return '----';
  const parts = String(orderNumber).split('-');
  return parts[parts.length - 1] || orderNumber;
}

export default function BoardPage() {
  const [orders, setOrders] = useState([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [nowText, setNowText] = useState(() => new Date().toLocaleTimeString('ko-KR'));
  const announcedRef = useRef(new Set());
  const firstLoadRef = useRef(true);

  const apiBase = window.location.pathname.toLowerCase().startsWith('/store') ? '/api/store' : '';

  const speakCall = (callNo) => {
    if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const utter = new SpeechSynthesisUtterance(
        `주문번호 ${callNo.split('').join(' ')} 번 고객님, 주문하신 메뉴가 준비되었습니다. 픽업대에서 받아가세요.`
      );
      utter.lang = 'ko-KR';
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  };

  const fetchOrders = async () => {
    try {
      const res = await fetch(`${apiBase}/api/orders/`);
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setOrders(list);

      const readyOrders = list.filter((o) => String(o.status || '').toUpperCase() === 'READY');
      if (firstLoadRef.current) {
        readyOrders.forEach((o) => announcedRef.current.add(o.id));
        firstLoadRef.current = false;
      } else {
        readyOrders.forEach((o) => {
          if (!announcedRef.current.has(o.id)) {
            announcedRef.current.add(o.id);
            speakCall(shortCallNo(o.order_number));
          }
        });
      }
    } catch (err) {
      console.error('전광판 조회 실패:', err);
    }
  };

  useEffect(() => {
    fetchOrders();
    const poll = setInterval(fetchOrders, 3000);
    const clock = setInterval(() => setNowText(new Date().toLocaleTimeString('ko-KR')), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [voiceEnabled]);

  const preparing = orders.filter((o) => {
    const st = String(o.status || 'WAITING').toUpperCase();
    return st === 'WAITING' || st === 'COOKING' || st === 'COMPLETED';
  });
  const ready = orders.filter((o) => String(o.status || '').toUpperCase() === 'READY');

  return (
    <div style={{ minHeight: '100vh', background: '#050814', color: '#f8fafc', padding: '1.5rem 2rem', boxSizing: 'border-box' }}>
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingBottom: '1.2rem',
          marginBottom: '1.5rem',
          borderBottom: '2px solid rgba(56, 189, 248, 0.25)',
          flexWrap: 'wrap',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Tv size={32} color="#38bdf8" />
          <div>
            <h1 style={{ margin: 0, fontSize: '1.9rem', fontWeight: 900, letterSpacing: '-0.02em' }}>
              MQnet Store 주문 호출 전광판
            </h1>
            <div style={{ fontSize: '0.9rem', color: '#94a3b8' }}>
              조리가 완료되면 오른쪽 화면에 주문번호가 표시됩니다
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <button
            onClick={() => setVoiceEnabled((v) => !v)}
            style={{
              padding: '0.55rem 1rem',
              borderRadius: '999px',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              background: voiceEnabled ? 'rgba(56, 189, 248, 0.2)' : 'rgba(100, 116, 139, 0.2)',
              color: voiceEnabled ? '#e0f2fe' : '#94a3b8',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            {voiceEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
            {voiceEnabled ? '음성 호출 ON' : '음성 호출 OFF'}
          </button>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#38bdf8', fontVariantNumeric: 'tabular-nums' }}>
            {nowText}
          </div>
        </div>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: '1.8rem', minHeight: '76vh' }}>
        {/* 왼쪽: 준비 중 / 조리 중 */}
        <section
          style={{
            background: 'rgba(15, 23, 42, 0.85)',
            border: '2px solid rgba(251, 191, 36, 0.35)',
            borderRadius: '22px',
            padding: '1.5rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '1.2rem',
              paddingBottom: '0.8rem',
              borderBottom: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <h2 style={{ margin: 0, fontSize: '1.55rem', color: '#fbbf24', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Clock size={26} /> 준비 중 (PREPARING)
            </h2>
            <span style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fbbf24' }}>{preparing.length}건</span>
          </div>

          {preparing.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#64748b', paddingTop: '5rem', fontSize: '1.15rem' }}>
              준비 중인 주문이 없습니다
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '1rem' }}>
              {preparing.map((o) => (
                <div
                  key={o.id}
                  style={{
                    background: 'rgba(30, 41, 59, 0.9)',
                    border: '1px solid rgba(251, 191, 36, 0.35)',
                    borderRadius: '16px',
                    padding: '1.2rem 0.8rem',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '2.3rem', fontWeight: 900, color: '#fef3c7', letterSpacing: '0.04em' }}>
                    {shortCallNo(o.order_number)}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#fbbf24', marginTop: '4px', fontWeight: 700 }}>
                    {String(o.status).toUpperCase() === 'COOKING' ? '🔥 조리 중' : '접수 완료'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 오른쪽: 조리 완료 · 픽업하세요 */}
        <section
          style={{
            background: 'linear-gradient(160deg, rgba(6, 78, 59, 0.45), rgba(15, 23, 42, 0.92))',
            border: '2px solid rgba(52, 211, 153, 0.7)',
            borderRadius: '22px',
            padding: '1.5rem',
            boxShadow: '0 0 40px rgba(16, 185, 129, 0.18)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '1.2rem',
              paddingBottom: '0.8rem',
              borderBottom: '1px solid rgba(52, 211, 153, 0.3)',
            }}
          >
            <h2 style={{ margin: 0, fontSize: '1.7rem', color: '#34d399', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <BellRing size={28} /> 조리 완료 · 픽업해 주세요! (READY)
            </h2>
            <span style={{ fontSize: '1.3rem', fontWeight: 900, color: '#34d399' }}>{ready.length}건</span>
          </div>

          {ready.length === 0 ? (
            <div style={{ textAlign: 'center', color: '#64748b', paddingTop: '5rem', fontSize: '1.2rem' }}>
              호출 대기 중인 완료 주문이 없습니다
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '1.2rem' }}>
              {ready.map((o) => (
                <div
                  key={o.id}
                  style={{
                    background: 'linear-gradient(135deg, #059669, #10b981)',
                    borderRadius: '20px',
                    padding: '1.6rem 1rem',
                    textAlign: 'center',
                    boxShadow: '0 10px 30px rgba(16, 185, 129, 0.45)',
                    color: '#ffffff',
                  }}
                >
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, opacity: 0.9, marginBottom: '4px' }}>
                    {o.table_name ? `${o.table_name} · 픽업 번호` : '픽업 번호'}
                  </div>
                  <div style={{ fontSize: '3.2rem', fontWeight: 900, letterSpacing: '0.05em', lineHeight: 1.1 }}>
                    {shortCallNo(o.order_number)}
                  </div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: '8px', color: '#fef08a' }}>
                    🔔 조리 완료!
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
