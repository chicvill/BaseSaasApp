import React from 'react';
import { Download, Film, FolderDown, Settings } from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, systemStatus }) {
  const isStandalone = systemStatus?.is_standalone;

  return (
    <nav className="yt-nav">
      <div className="yt-nav-brand">
        <h1 className="yt-nav-title">
          <Film size={20} color="#22d3ee" style={{ flex: 'none' }} />
          <span>MQnet YTDownloader</span>
        </h1>
        <span className={isStandalone ? "badge badge-standalone" : "badge badge-saas"} style={{ whiteSpace: 'nowrap' }}>
          {isStandalone ? "LOCAL" : "CLOUD"}
        </span>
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
  );
}
