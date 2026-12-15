import React, { useState, useEffect } from 'react';
import { Download, Film, FolderDown, Settings, Smartphone, ExternalLink, X } from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, systemStatus }) {
  const isStandalone = systemStatus?.is_standalone;
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showPwaGuide, setShowPwaGuide] = useState(false);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isKakao = /KAKAOTALK/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  useEffect(() => {
    const standalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    setIsInstalled(Boolean(standalone));

    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowPwaGuide(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          setIsInstalled(true);
        }
        setDeferredPrompt(null);
        return;
      } catch (_) {}
    }
    setShowPwaGuide(true);
  };

  const openInChromeUrl = (() => {
    if (typeof window === 'undefined') return '#';
    const cur = window.location.href.replace(/^https?:\/\//i, '');
    const scheme = window.location.protocol === 'https:' ? 'https' : 'http';
    return `intent://${cur}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  })();

  return (
    <>
      {isKakao && (
        <div style={{
          background: 'linear-gradient(90deg, #f59e0b, #d97706)',
          color: '#0f172a',
          padding: '0.6rem 0.9rem',
          fontSize: '0.82rem',
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap'
        }}>
          <span>⚠️ 카카오톡 브라우저에서는 파일 저장·앱 설치가 제한될 수 있습니다. Chrome/Safari로 열어 주세요.</span>
          {isAndroid ? (
            <a
              href={openInChromeUrl}
              style={{
                background: '#0f172a',
                color: '#fff',
                padding: '0.35rem 0.7rem',
                borderRadius: '6px',
                textDecoration: 'none',
                fontSize: '0.78rem',
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              <ExternalLink size={13} /> Chrome으로 열기
            </a>
          ) : (
            <span style={{ fontSize: '0.75rem' }}>우측 상단 ⋮ → 다른 브라우저로 열기</span>
          )}
        </div>
      )}

      <nav className="yt-nav">
        <div className="yt-nav-brand">
          <h1 className="yt-nav-title">
            <Film size={20} color="#22d3ee" style={{ flex: 'none' }} />
            <span>MQnet YTDownloader</span>
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="btn-primary"
                style={{
                  background: 'linear-gradient(135deg, #10b981, #059669)',
                  padding: '0.3rem 0.65rem',
                  fontSize: '0.76rem',
                  borderRadius: '999px',
                  whiteSpace: 'nowrap',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <Smartphone size={13} />
                앱 설치
              </button>
            )}
            <span className={isStandalone ? "badge badge-standalone" : "badge badge-saas"} style={{ whiteSpace: 'nowrap' }}>
              {isStandalone ? "LOCAL" : "CLOUD"}
            </span>
          </div>
        </div>

        <div className="yt-nav-tabs">
          <button
            onClick={() => setActiveTab('downloader')}
            className="btn-primary yt-nav-tab"
            style={{ background: activeTab === 'downloader' ? 'var(--accent-cyan)' : 'transparent', border: '1px solid var(--border-color)' }}
          >
            <Download size={15} style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            다운로드
          </button>

          <button
            onClick={() => setActiveTab('library')}
            className="btn-primary yt-nav-tab"
            style={{ background: activeTab === 'library' ? 'var(--accent-purple)' : 'transparent', border: '1px solid var(--border-color)' }}
          >
            <FolderDown size={15} style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            라이브러리
          </button>

          <button
            onClick={() => setActiveTab('admin')}
            className="btn-primary yt-nav-tab"
            style={{ background: activeTab === 'admin' ? 'var(--bg-card)' : 'transparent', border: '1px solid var(--border-color)' }}
          >
            <Settings size={15} style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            설정
          </button>
        </div>
      </nav>

      {showPwaGuide && (
        <div
          onClick={() => setShowPwaGuide(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '400px',
              background: '#1e293b',
              border: '1px solid rgba(255,255,255,0.16)',
              borderRadius: '14px',
              padding: '1.2rem',
              color: '#f8fafc',
              boxShadow: '0 24px 60px rgba(0,0,0,0.45)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem' }}>📲 스마트폰 앱으로 설치하기</h3>
              <button
                type="button"
                onClick={() => setShowPwaGuide(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ fontSize: '0.88rem', color: '#cbd5e1', lineHeight: 1.7, marginBottom: '1rem' }}>
              {isIOS ? (
                <>
                  <div>1. <strong>Safari</strong> 브라우저 하단의 <strong>공유 버튼(□↑)</strong>을 누릅니다.</div>
                  <div>2. 아래로 내려 <strong>[홈 화면에 추가]</strong>를 선택하면 바탕화면 앱 아이콘이 생성됩니다.</div>
                </>
              ) : (
                <>
                  <div>1. 카카오톡으로 열었다면 우측 상단 <strong>⋮ → 다른 브라우저(Chrome)로 열기</strong>를 눌러 주세요.</div>
                  <div>2. Chrome 우측 상단 <strong>⋮ → [홈 화면에 추가] 또는 [앱 설치]</strong>를 누르면 앱처럼 바로 실행됩니다.</div>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowPwaGuide(false)}
              className="btn-primary"
              style={{ width: '100%' }}
            >
              닫기
            </button>
          </div>
        </div>
      )}
    </>
  );
}
