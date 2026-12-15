import React, { useState, useEffect, useRef } from 'react';
import { Download, Youtube, Music, Video, Sparkles, CheckCircle2, Clock, Clipboard, FileText, ExternalLink, Trash2, RefreshCw } from 'lucide-react';
import { getApiBase, getMediaApiBase, getSessionHeaders } from '../utils/api';

export default function DownloaderPage() {
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState('video'); // video | audio | summary | video_summary
  const [quality, setQuality] = useState('720p');
  const [preview, setPreview] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const pendingNotifyRef = useRef(new Set());

  useEffect(() => {
    fetchJobs();

    // 페이지 이탈(창 닫기) 시 현재 세션 임시자료 자동 정리
    const handleUnload = () => {
      const sid = sessionStorage.getItem('mqnet_session_id');
      if (sid && navigator.sendBeacon) {
        navigator.sendBeacon(`${getApiBase()}/session/cleanup`, JSON.stringify({ session_id: sid }));
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => window.removeEventListener('beforeunload', handleUnload);
  }, []);

  useEffect(() => {
    const hasActive = jobs.some(j => j.status === 'DOWNLOADING' || j.status === 'PENDING');
    const interval = setInterval(fetchJobs, hasActive ? 1000 : 3000);
    return () => clearInterval(interval);
  }, [jobs]);

  const handleDeleteJob = async (jobId) => {
    try {
      await fetch(`${getMediaApiBase()}/${jobId}`, { 
        method: 'DELETE',
        headers: getSessionHeaders()
      });
      fetchJobs();
    } catch (err) {
      console.error(err);
    }
  };

  const handleCleanupSession = async () => {
    if (!confirm('현재 세션에서 다운로드한 모든 임시 파일을 초기화하시겠습니까?')) return;
    setCleaning(true);
    try {
      const res = await fetch(`${getApiBase()}/session/cleanup`, {
        method: 'POST',
        headers: getSessionHeaders()
      });
      if (res.ok) {
        setMsg('🧹 세션 임시 다운로드 파일이 성공적으로 초기화되었습니다.');
        fetchJobs();
      }
    } catch (err) {
      setMsg('초기화 중 오류 발생: ' + err.message);
    } finally {
      setCleaning(false);
    }
  };

  const fetchJobs = async () => {
    try {
      const res = await fetch(`${getApiBase()}/jobs`, {
        headers: getSessionHeaders()
      });
      if (!res.ok) {
        setJobs([]);
        return;
      }
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setJobs(list);

      // 방금 요청한 작업이 COMPLETED가 되면 사용자가 직접 [📥 기기에 저장]을 눌러 저장하도록 안내
      list.forEach((job) => {
        if (job.status === 'COMPLETED' && pendingNotifyRef.current.has(job.id)) {
          pendingNotifyRef.current.delete(job.id);
          setMsg('✅ 변환 완료! 아래 작업 목록에서 [📥 기기에 저장] 버튼을 눌러 저장해 주세요. (저장 후 서버 임시 파일은 자동 삭제됩니다)');
        }
      });
    } catch (err) {
      setJobs([]);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.includes('http')) {
        setUrl(text);
        fetchPreview(text);
      } else {
        setMsg("클립보드에 유효한 URL이 없습니다.");
      }
    } catch (err) {
      setMsg("클립보드 접근 권한을 허용해주세요.");
    }
  };

  const fetchPreview = async (targetUrl) => {
    const inputUrl = targetUrl || url;
    if (!inputUrl) return;
    setPreviewLoading(true);
    setPreview(null);
    try {
      const res = await fetch(`${getApiBase()}/preview`, {
        method: 'POST',
        headers: getSessionHeaders(),
        body: JSON.stringify({ url: inputUrl })
      });
      if (res.ok) {
        const data = await res.json();
        setPreview(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleStartDownload = async () => {
    if (!url) {
      setMsg("유튜브 URL을 입력해주세요.");
      return;
    }
    setLoading(true);
    setMsg("다운로드 요청을 전송하고 있습니다...");
    try {
      const res = await fetch(`${getApiBase()}/process`, {
        method: 'POST',
        headers: getSessionHeaders(),
        body: JSON.stringify({ url, mode, quality })
      });
      let data = {};
      try {
        data = await res.json();
      } catch (jsonErr) {
        data = { detail: `서버 응답 오류 (HTTP ${res.status})` };
      }
      if (res.ok) {
        if (data?.id) {
          pendingNotifyRef.current.add(data.id);
        }
        const label =
          mode === 'summary'
            ? 'AI 요약 생성'
            : mode === 'video_summary'
            ? '원본 변환 + AI 요약'
            : '원본 변환';
        setMsg(`[진행 중] ${label} 시작! 완료되면 아래 [📥 기기에 저장] 버튼이 열립니다. (저장 후 서버 임시 파일은 자동 삭제됩니다)`);
        setUrl('');
        setPreview(null);
        fetchJobs();
      } else {
        setMsg(`[오류] ${data.detail || '다운로드 요청 실패'}`);
      }
    } catch (err) {
      setMsg("서버 통신 오류: " + (err.message || "네트워크 연결 확인 필요"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          <h3 style={{ margin: 0 }}>URL 및 옵션 입력</h3>
          <button onClick={handlePasteClipboard} className="btn-primary" style={{ background: 'var(--bg-card)', padding: '0.45rem 0.85rem', fontSize: '0.85rem', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <Clipboard size={14} />
            붙여넣기
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
          <input
            className="input-field yt-url-input"
            style={{
              margin: 0,
              flex: 1,
              minWidth: 0,
              backgroundColor: '#fff1f2',
              color: '#0f172a',
              borderColor: '#fda4af'
            }}
            placeholder="유튜브 주소를 붙여넣어주세요."
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (e.target.value.length > 20) fetchPreview(e.target.value);
            }}
          />
          <button onClick={() => fetchPreview()} className="btn-primary" style={{ background: 'var(--bg-card)', whiteSpace: 'nowrap' }}>
            미리보기
          </button>
        </div>

        {previewLoading && <div style={{ color: 'var(--text-muted)', marginBottom: '1rem' }}>영상 정보를 불러오는 중...</div>}

        {preview && (
          <div style={{ display: 'flex', gap: '1rem', background: 'var(--bg-secondary)', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
            {preview.thumbnail && <img src={preview.thumbnail} alt="thumbnail" style={{ width: '120px', borderRadius: '6px', objectFit: 'cover' }} />}
            <div>
              <strong style={{ fontSize: '1.05rem', color: '#22d3ee' }}>{preview.title}</strong>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                채널: {preview.uploader} | 재생시간: {preview.duration}
              </div>
            </div>
          </div>
        )}

        <div style={{ marginBottom: '1rem' }}>
          <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            작업 유형 선택 (원본 복사 / AI 요약)
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.6rem' }}>
            {[
              { id: 'video', label: '🎬 원본 비디오 (MP4)', desc: '영상+음성 원본만 빠르게 저장' },
              { id: 'audio', label: '🎵 원본 오디오 (M4A)', desc: '음원만 추출해 저장' },
              { id: 'summary', label: '📝 AI 요약만 (.md)', desc: '영상 다운로드 없이 핵심 요약만' },
              { id: 'video_summary', label: '✨ 원본 + AI 요약', desc: '영상과 요약 파일 모두 저장' },
            ].map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  style={{
                    textAlign: 'left',
                    padding: '0.75rem 0.9rem',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    border: active ? '1.5px solid #22d3ee' : '1px solid rgba(255,255,255,0.12)',
                    background: active ? 'rgba(34, 211, 238, 0.16)' : 'rgba(15, 23, 42, 0.5)',
                    color: '#f8fafc',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '0.9rem', color: active ? '#22d3ee' : '#f8fafc' }}>
                    {opt.label}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {(mode === 'video' || mode === 'video_summary') && (
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.4rem', color: 'var(--text-muted)' }}>화질 / 해상도</label>
            <select className="input-field" value={quality} onChange={(e) => setQuality(e.target.value)}>
              <option value="720p">720p HD (빠른 변환 추천)</option>
              <option value="1080p">1080p Full HD</option>
            </select>
          </div>
        )}

        <button onClick={handleStartDownload} className="btn-primary" disabled={loading} style={{ width: '100%' }}>
          <Download size={18} style={{ marginRight: '6px', verticalAlign: 'middle' }} />
          {loading
            ? '요청 전송 중...'
            : mode === 'summary'
            ? 'AI 요약 생성 시작'
            : mode === 'video_summary'
            ? '원본 변환 + AI 요약 시작'
            : '원본 변환 시작'}
        </button>

        {msg && (
          <div style={{ marginTop: '1rem', padding: '0.8rem', background: 'var(--bg-secondary)', borderRadius: '8px', color: '#22d3ee' }}>
            {msg}
          </div>
        )}
      </div>

      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '0.8rem' }}>
          <h3 style={{ margin: 0 }}>작업 목록</h3>
          <button 
            onClick={handleCleanupSession} 
            disabled={cleaning}
            className="btn-primary" 
            style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#fca5a5', padding: '0.4rem 0.75rem', fontSize: '0.8rem', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            title="현재 내 세션의 임시 다운로드 파일만 삭제하여 저장소를 초기화합니다"
          >
            <RefreshCw size={13} />
            {cleaning ? "초기화 중..." : "임시자료 초기화"}
          </button>
        </div>
        <div style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          {jobs.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '2rem' }}>
              진행 중이거나 완료된 다운로드 내역이 없습니다.
            </div>
          ) : (
            jobs.map((job) => (
              <div
                key={job.id}
                style={{
                  background: 'var(--bg-secondary)',
                  padding: '1rem',
                  borderRadius: '8px',
                  borderLeft:
                    job.status === 'COMPLETED' || job.status === 'DELIVERED'
                      ? '4px solid #34d399'
                      : job.status === 'FAILED'
                      ? '4px solid #f43f5e'
                      : '4px solid #fbbf24'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
                  <strong style={{ flex: '1 1 180px', minWidth: 0, wordBreak: 'break-word' }}>{job.title || job.url}</strong>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, marginLeft: 'auto' }}>
                    <span style={{
                      fontSize: '0.8rem',
                      fontWeight: 'bold',
                      color:
                        job.status === 'COMPLETED' || job.status === 'DELIVERED'
                          ? '#34d399'
                          : job.status === 'FAILED'
                          ? '#f43f5e'
                          : '#fbbf24',
                      display: 'inline-flex',
                      alignItems: 'center',
                      whiteSpace: 'nowrap'
                    }}>
                      {(job.status === 'COMPLETED' || job.status === 'DELIVERED') && (
                        <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                      )}
                      {job.status === 'DOWNLOADING' && <Clock size={14} className="spin-icon" style={{ verticalAlign: 'middle', marginRight: '4px' }} />}
                      {job.status === 'DOWNLOADING'
                        ? `DOWNLOADING ${(job.progress || 0).toFixed(1)}%`
                        : job.status === 'COMPLETED'
                        ? '변환 완료 · 저장 대기'
                        : job.status === 'DELIVERED'
                        ? '저장 완료 · 서버 자동 삭제됨'
                        : job.status}
                    </span>
                    <button
                      onClick={() => handleDeleteJob(job.id)}
                      title="작업 내역 삭제"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        padding: '4px',
                        borderRadius: '4px',
                        display: 'inline-flex',
                        alignItems: 'center'
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.color = '#f43f5e'}
                      onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-muted)'}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {job.status === 'DOWNLOADING' && (
                  <div style={{ marginTop: '10px' }}>
                    <div style={{
                      width: '100%',
                      height: '8px',
                      background: 'rgba(255, 255, 255, 0.08)',
                      borderRadius: '4px',
                      overflow: 'hidden',
                      position: 'relative'
                    }}>
                      <div style={{
                        width: `${Math.min(100, Math.max(0, job.progress || 0))}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #3b82f6, #8b5cf6, #ec4899)',
                        borderRadius: '4px',
                        transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                        boxShadow: '0 0 10px rgba(139, 92, 246, 0.5)'
                      }} />
                    </div>
                    <div style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginTop: '6px',
                      fontSize: '0.78rem',
                      color: '#94a3b8'
                    }}>
                      <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                        {(job.progress || 0).toFixed(1)}% 다운로드 중...
                      </span>
                      <span>
                        {job.speed ? `⚡ ${job.speed}` : ''} {job.eta ? `· ⏱ 남은 시간: ${job.eta}` : ''}
                      </span>
                    </div>
                  </div>
                )}

                {job.status === 'FAILED' && job.error_message && (
                  <div style={{ marginTop: '8px', padding: '0.6rem 0.75rem', borderRadius: '6px', background: 'rgba(244, 63, 94, 0.14)', border: '1px solid rgba(244, 63, 94, 0.4)', color: '#fda4af', fontSize: '0.8rem', lineHeight: 1.5, wordBreak: 'break-word' }}>
                    실패 사유: {job.error_message}
                  </div>
                )}

                {job.filename && (
                  <div style={{ marginTop: '6px', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    파일: {job.filename} ({job.file_size_mb} MB)
                  </div>
                )}

                {((job.status === 'COMPLETED' && job.filename) || job.ai_summary) && (
                  <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {job.status === 'COMPLETED' && job.filename && (
                        <a
                          href={`${getApiBase()}/file/${job.id}`}
                          download={job.filename}
                          onClick={() => {
                            setMsg('📥 기기 다운로드 폴더로 저장을 시작했습니다! 완료 후 서버 임시 파일은 자동 삭제됩니다.');
                            setTimeout(fetchJobs, 2500);
                          }}
                          className="btn-primary"
                          style={{
                            background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
                            border: 'none',
                            color: '#ffffff',
                            padding: '0.55rem 0.95rem',
                            minHeight: '42px',
                            fontSize: '0.88rem',
                            fontWeight: 700,
                            borderRadius: '8px',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flex: '1 1 200px'
                          }}
                        >
                          <Download size={16} style={{ marginRight: '6px' }} />
                          기기에 저장 ({job.file_size_mb} MB)
                        </a>
                      )}
                      {job.ai_summary && (
                        <a
                          href={`${getApiBase()}/summary-file/${job.id}`}
                          download
                          onClick={() => {
                            setMsg('📄 AI 요약(.md) 파일을 다운로드 폴더로 저장합니다.');
                            setTimeout(fetchJobs, 1500);
                          }}
                          className="btn-primary"
                          style={{
                            background: 'rgba(192, 132, 252, 0.2)',
                            border: '1px solid #c084fc',
                            color: '#e9d5ff',
                            padding: '0.55rem 0.9rem',
                            minHeight: '42px',
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            borderRadius: '8px',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <FileText size={15} style={{ marginRight: '6px' }} />
                          AI 요약 (.md) 저장
                        </a>
                      )}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                      📱 스마트폰: 내 파일 → Download 폴더 / PC: 다운로드 폴더 (HTTP 접속 경고 시 [계속] 선택)
                    </div>
                  </div>
                )}

                {job.ai_summary && (
                  <div style={{ marginTop: '8px', padding: '0.8rem', background: 'var(--bg-card)', borderRadius: '6px', fontSize: '0.85rem', color: '#f8fafc', whiteSpace: 'pre-wrap', lineHeight: '1.5' }}>
                    <Sparkles size={14} color="#c084fc" style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                    {job.ai_summary}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
