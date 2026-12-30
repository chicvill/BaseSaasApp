import { useEffect, useState, useRef } from 'react';
import ReactCrop from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import PortalHeader from './PortalHeader';

const DEFAULT_CROP = { unit: '%', width: 65, height: 65, x: 17.5, y: 17.5 };

export default function App() {
  const [userName, setUserName] = useState('');
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState('idle');
  const [analyzeError, setAnalyzeError] = useState('');
  const [imageBase64, setImageBase64] = useState('');
  const [cropSrc, setCropSrc] = useState('');
  const [crop, setCrop] = useState(DEFAULT_CROP);
  const [completedCrop, setCompletedCrop] = useState(null);
  const imgRef = useRef(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  // 실시간 웹캠 상태 (HTTPS 또는 localhost 보안 환경에서만 동작)
  const isSecureOrigin =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1');

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // input ref 분리 (1: 즉석 카메라 촬영, 2: 앨범/파일 탐색기)
  const cameraInputRef = useRef(null);
  const albumInputRef = useRef(null);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 웹캠 스트림 정지
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  // 1. 모바일 또는 HTTPS/localhost용 카메라 트리거
  const handleCameraClick = () => {
    setCameraError('');
    // HTTPS 환경에서는 브라우저 실시간 뷰파인더 웹캠 시도
    if (isSecureOrigin && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      startWebcam();
    } else {
      // 일반 HTTP(IP 접속 등)이거나 모바일인 경우: OS 표준 카메라 촬영 앱 즉시 실행
      if (cameraInputRef.current) {
        cameraInputRef.current.click();
      }
    }
  };

  // 실시간 웹캠 실행 (HTTPS 전용)
  const startWebcam = async () => {
    setImageBase64('');
    setCropSrc('');
    setResult(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      setIsCameraActive(true);

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 100);
    } catch (err) {
      console.warn('웹캠 열기 실패:', err);
      // 웹캠 실패 시 모바일/표준 파일 카메라로 자동 폴백 안내
      if (cameraInputRef.current) {
        cameraInputRef.current.click();
      }
    }
  };

  // 웹캠 캡처
  const captureFromWebcam = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    stopCamera();
    setCropSrc(dataUrl);
  };

  // 파일 선택 공통 핸들러
  const handleFileChange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    reset();
    const reader = new FileReader();
    reader.onload = (event) => setCropSrc(event.target.result);
    reader.readAsDataURL(file);
    // input 리셋 (동일 사진 재선택 가능하게)
    e.target.value = '';
  };

  const analyze = async () => {
    if (!imageBase64) {
      alert('먼저 얼굴 사진을 촬영하거나 업로드해주세요!');
      return;
    }
    setAnalyzeError('');
    setResult(null);
    setStatus('analyzing');
    try {
      const res = await fetch('/api/ai_gwansang/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_data: imageBase64, user_name: userName.trim() || '사용자' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.detail || data.message || '분석에 실패했습니다.';
        setStatus('error');
        setAnalyzeError(msg);
        return;
      }
      setResult(data.result);
      setStatus('done');
    } catch (err) {
      setStatus('error');
      setAnalyzeError('분석 요청 중 네트워크 오류가 발생했습니다. 잠시 후 다시 시도해주세요.');
    }
  };

  // 새 이미지 로드 시 표시 크기 기준 중앙 정사각형 크롭을 자동 초기화 (이전 사진 좌표 잔존 방지)
  const handleImageLoad = (e) => {
    const img = e.currentTarget;
    const dispW = img.width || img.clientWidth;
    const dispH = img.height || img.clientHeight;
    if (!dispW || !dispH) return;
    const side = Math.round(Math.min(dispW, dispH) * 0.72);
    const initialPxCrop = {
      unit: 'px',
      x: Math.round((dispW - side) / 2),
      y: Math.round((dispH - side) / 2),
      width: side,
      height: side,
    };
    setCrop(initialPxCrop);
    setCompletedCrop(initialPxCrop);
  };

  const handleCropComplete = () => {
    if (!imgRef.current) return;
    const image = imgRef.current;
    const dispW = image.width || image.clientWidth;
    const dispH = image.height || image.clientHeight;
    if (!dispW || !dispH || !image.naturalWidth || !image.naturalHeight) return;

    const scaleX = image.naturalWidth / dispW;
    const scaleY = image.naturalHeight / dispH;

    // 유효한 크롭 영역이 없거나 너무 작으면 중앙 정사각형 자동 사용
    let srcX, srcY, srcW, srcH;
    if (completedCrop && completedCrop.width >= 20 && completedCrop.height >= 20) {
      if (completedCrop.unit === '%') {
        srcX = (completedCrop.x / 100) * image.naturalWidth;
        srcY = (completedCrop.y / 100) * image.naturalHeight;
        srcW = (completedCrop.width / 100) * image.naturalWidth;
        srcH = (completedCrop.height / 100) * image.naturalHeight;
      } else {
        srcX = completedCrop.x * scaleX;
        srcY = completedCrop.y * scaleY;
        srcW = completedCrop.width * scaleX;
        srcH = completedCrop.height * scaleY;
      }
    } else {
      const side = Math.min(image.naturalWidth, image.naturalHeight) * 0.75;
      srcX = (image.naturalWidth - side) / 2;
      srcY = (image.naturalHeight - side) / 2;
      srcW = side;
      srcH = side;
    }

    // 원본 경계 내로 안전하게 클램핑 (검정 여백/빈 크롭 방지)
    srcX = Math.max(0, Math.min(srcX, image.naturalWidth - 1));
    srcY = Math.max(0, Math.min(srcY, image.naturalHeight - 1));
    srcW = Math.max(40, Math.min(srcW, image.naturalWidth - srcX));
    srcH = Math.max(40, Math.min(srcH, image.naturalHeight - srcY));

    const MAX_WIDTH = 800;
    let targetWidth = Math.round(srcW);
    let targetHeight = Math.round(srcH);
    if (targetWidth > MAX_WIDTH) {
      targetHeight = Math.round(targetHeight * (MAX_WIDTH / targetWidth));
      targetWidth = MAX_WIDTH;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(image, srcX, srcY, srcW, srcH, 0, 0, targetWidth, targetHeight);

    setImageBase64(canvas.toDataURL('image/jpeg', 0.88));
    setCropSrc('');
    setAnalyzeError('');
  };

  const reset = () => {
    stopCamera();
    setImageBase64('');
    setCropSrc('');
    setCrop(DEFAULT_CROP);
    setCompletedCrop(null);
    setResult(null);
    setAnalyzeError('');
    setStatus('idle');
    setCameraError('');
  };

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #0f172a, #1f2937)',
      color: '#f8fafc',
      fontFamily: 'sans-serif',
      display: 'flex',
      flexDirection: 'column'
    }}>
      <PortalHeader appName="AI 관상 분석" appIcon="🔮" category="AI Vision" />
      <div style={{ flex: 1, padding: isMobile ? '20px 10px' : '40px 20px' }}>
        <div style={{ maxWidth: 640, margin: '0 auto' }}>
          <h1 style={{ fontSize: isMobile ? '1.8rem' : '2.5rem', margin: 0 }}>🔮 AI 관상</h1>
          <p style={{ color: '#cbd5e1', marginTop: 8, fontSize: isMobile ? '0.9rem' : '1rem' }}>
            로그인 없이 사진 한 장으로 재미로 보는 관상! 즉석 카메라 촬영 또는 앨범 사진을 모두 지원합니다.
          </p>

          <div style={{ background: '#111827', borderRadius: 16, padding: isMobile ? 16 : 24, border: '1px solid #334155', marginTop: 24, display: 'grid', gap: 14 }}>
            <label>
              이름 (선택)
              <input
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="결과에 표시할 이름"
                style={inputStyle}
              />
            </label>

            {/* 촬영 및 업로드 버튼 영역 (상시 명확한 2개 버튼 제공) */}
            {!isCameraActive && !cropSrc && !imageBase64 && (
              <div>
                <div style={{ marginBottom: 10, fontWeight: 'bold', color: '#e2e8f0' }}>사진 등록 방법 선택 📸</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <button
                    type="button"
                    onClick={handleCameraClick}
                    style={{ ...actionButton, background: 'linear-gradient(135deg, #3b82f6, #2563eb)' }}
                  >
                    📷 카메라로 즉석 촬영
                  </button>
                  <button
                    type="button"
                    onClick={() => albumInputRef.current && albumInputRef.current.click()}
                    style={{ ...actionButton, background: 'linear-gradient(135deg, #475569, #334155)' }}
                  >
                    🖼️ 사진 앨범/파일 찾기
                  </button>
                </div>

                {/* 1. 즉석 촬영 전용 (모바일 OS 카메라 실행) */}
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="user"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />

                {/* 2. 갤러리/파일 찾기 전용 (capture 속성 없이 앨범/탐색기 팝업) */}
                <input
                  ref={albumInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
              </div>
            )}

            {/* 카메라 에러 알림 */}
            {cameraError && (
              <div style={{ background: '#7f1d1d', color: '#fecaca', padding: 12, borderRadius: 10, fontSize: '0.9rem', lineHeight: 1.5 }}>
                ⚠️ {cameraError}
              </div>
            )}

            {/* 실시간 웹캠 뷰파인더 (HTTPS 환경 지원 시) */}
            {isCameraActive && (
              <div style={{ textAlign: 'center', background: '#0f172a', padding: 12, borderRadius: 14, border: '1px solid #334155' }}>
                <div style={{ color: '#38bdf8', marginBottom: 10, fontWeight: 'bold' }}>
                  정면을 바라보고 아래 촬영 버튼을 눌러주세요 📸
                </div>
                <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', borderRadius: 12, overflow: 'hidden' }}>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    style={{ width: '100%', maxHeight: '55vh', transform: 'scaleX(-1)', background: '#000', display: 'block', borderRadius: 12 }}
                  />
                  <div style={{
                    position: 'absolute',
                    top: '15%',
                    left: '25%',
                    width: '50%',
                    height: '70%',
                    border: '2px dashed rgba(56, 189, 248, 0.7)',
                    borderRadius: '50%',
                    pointerEvents: 'none'
                  }} />
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 14 }}>
                  <button onClick={captureFromWebcam} style={{ ...primaryButton, flex: 1, padding: '14px' }}>
                    📸 찰칵! 촬영하기
                  </button>
                  <button onClick={stopCamera} style={{ ...secondaryButton, minWidth: 90 }}>
                    취소
                  </button>
                </div>
              </div>
            )}

            {/* 크롭(얼굴 맞추기) 선택 화면 */}
            {cropSrc && !imageBase64 && (
              <div style={{ textAlign: 'center', background: '#0f172a', padding: 12, borderRadius: 12, border: '1px solid #334155' }}>
                <div style={{ color: '#fbbf24', marginBottom: 12, fontWeight: 'bold' }}>
                  네모 박스를 조절하여 얼굴 중심을 맞춰주세요!
                </div>
                <ReactCrop
                  crop={crop}
                  onChange={(c) => setCrop(c)}
                  onComplete={(c) => setCompletedCrop(c)}
                  aspect={1}
                >
                  <img
                    ref={imgRef}
                    src={cropSrc}
                    alt="Crop preview"
                    onLoad={handleImageLoad}
                    style={{ maxWidth: '100%', maxHeight: '50vh' }}
                  />
                </ReactCrop>
                <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                  <button onClick={handleCropComplete} style={{ ...primaryButton, flex: 1 }}>
                    ✅ 얼굴 선택 완료
                  </button>
                  <button onClick={reset} style={{ ...secondaryButton, minWidth: 90 }}>
                    다시 찍기
                  </button>
                </div>
              </div>
            )}

            {/* 선택 완료 미리보기 */}
            {imageBase64 && !cropSrc && (
              <div style={{ textAlign: 'center', background: '#0f172a', padding: 14, borderRadius: 12, border: '1px solid #334155' }}>
                <img src={imageBase64} alt="미리보기" style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 12, border: '2px solid #10b981' }} />
                <div style={{ color: '#10b981', fontSize: '0.9rem', marginTop: 6, fontWeight: 'bold' }}>✅ 준비 완료!</div>
                <button onClick={reset} style={{ ...secondaryButton, marginTop: 10, fontSize: '0.85rem' }}>🔄 다른 사진 찍기/선택</button>
              </div>
            )}

            {/* 분석 오류 안내 배너 */}
            {analyzeError && (
              <div style={{
                background: '#7f1d1d',
                border: '1px solid #ef4444',
                color: '#fecaca',
                padding: '12px 14px',
                borderRadius: 10,
                fontSize: '0.92rem',
                lineHeight: 1.5,
              }}>
                ⚠️ {analyzeError}
              </div>
            )}

            {/* 분석 실행 버튼 */}
            {imageBase64 && (
              <button
                onClick={analyze}
                disabled={status === 'analyzing'}
                style={{ ...primaryButton, opacity: status !== 'analyzing' ? 1 : 0.5, fontSize: '1.1rem', padding: '14px' }}
              >
                {status === 'analyzing' ? 'AI가 관상을 분석 중입니다... 잠시만 기다려주세요⏳' : '🔮 관상 보기'}
              </button>
            )}
          </div>

          {/* 결과 화면 */}
          {result && (
            <div style={{ marginTop: 30, background: '#111827', border: '1px solid #334155', borderRadius: 16, padding: 20 }}>
              {result.is_mock && (
                <div style={{
                  marginBottom: 16,
                  padding: '12px 14px',
                  background: '#451a03',
                  border: '1px solid #f59e0b',
                  borderRadius: 10,
                  color: '#fde68a',
                  fontSize: '0.9rem',
                  lineHeight: 1.5,
                }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    ⚠️ 실제 AI 분석에 실패하여 샘플(Mock) 결과가 표시되었습니다.
                  </div>
                  {result.error_message && (
                    <div style={{ color: '#fed7aa', fontSize: '0.85rem' }}>
                      원인: {result.error_message}
                    </div>
                  )}
                </div>
              )}
              <h3 style={{ borderBottom: '1px solid #334155', paddingBottom: 10, marginTop: 0 }}>
                ✨ AI 관상 분석 결과 ✨ {result.is_mock && <span style={{ fontSize: '0.8rem', color: '#fbbf24' }}>(샘플)</span>}
              </h3>
              <div style={{ marginTop: 16, display: 'grid', gap: 12, lineHeight: 1.6 }}>
                <div><strong style={{ color: '#f59e0b' }}>동물상:</strong> {result.animalType} ({result.overallScore}점)</div>
                <div><strong style={{ color: '#f59e0b' }}>인상 요약:</strong> {result.animalDescription}</div>
                {result.observedFeatures && (
                  <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: 12, fontSize: '0.9rem', display: 'grid', gap: 6 }}>
                    <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 2 }}>🔍 AI가 사진에서 관찰한 이목구비 특징</div>
                    {result.observedFeatures.eyes && <div>• <strong>눈매:</strong> {result.observedFeatures.eyes}</div>}
                    {result.observedFeatures.eyebrowsAndForehead && <div>• <strong>눈썹·이마:</strong> {result.observedFeatures.eyebrowsAndForehead}</div>}
                    {result.observedFeatures.noseAndCheeks && <div>• <strong>코·볼:</strong> {result.observedFeatures.noseAndCheeks}</div>}
                    {result.observedFeatures.jawAndVibe && <div>• <strong>턱선·인상:</strong> {result.observedFeatures.jawAndVibe}</div>}
                  </div>
                )}
                <div><strong style={{ color: '#f59e0b' }}>성향:</strong> {result.personality}</div>
                <hr style={{ borderColor: '#334155', margin: '8px 0' }} />
                <div><strong style={{ color: '#10b981' }}>💰 재물운:</strong> {result.wealthLuck}</div>
                <div><strong style={{ color: '#3b82f6' }}>🏢 직업운:</strong> {result.careerLuck}</div>
                <div><strong style={{ color: '#ec4899' }}>💖 연애운:</strong> {result.loveLuck}</div>
                <div style={{ marginTop: 8, padding: 12, background: '#1e293b', borderRadius: 8 }}>
                  <strong>💡 조언:</strong> {result.advice}
                </div>
              </div>
              <button onClick={reset} style={{ ...secondaryButton, marginTop: 16, width: '100%' }}>🔄 다른 사진으로 다시 보기</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const inputStyle = {
  width: '100%',
  marginTop: 6,
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid #475569',
  background: '#0f172a',
  color: '#f8fafc',
  boxSizing: 'border-box',
};

const actionButton = {
  color: '#ffffff',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 12,
  padding: '14px 12px',
  fontWeight: 700,
  cursor: 'pointer',
  fontSize: '0.95rem',
};

const primaryButton = {
  background: 'linear-gradient(135deg, #f59e0b, #fbbf24)',
  color: '#111827',
  border: 'none',
  borderRadius: 12,
  padding: '12px 16px',
  fontWeight: 700,
  cursor: 'pointer',
};

const secondaryButton = {
  background: '#0f172a',
  color: '#f8fafc',
  border: '1px solid #334155',
  borderRadius: 12,
  padding: '10px 16px',
  fontWeight: 700,
  cursor: 'pointer',
};
