/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  RefreshCw,
  Sparkles,
  Info,
  AlertCircle,
  Shirt,
  Scissors,
  Wand2,
  Heart,
  Loader2,
  CheckCircle2,
  Home,
  Upload,
  Crop as CropIcon,
  Users,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactCrop, { type Crop, type PixelCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import { analyzeFace, AnalysisResult, generateHairPreview } from './services/gemini';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function App() {
  const [image, setImage] = useState<string | null>(null);
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [isFromCamera, setIsFromCamera] = useState(false);
  const [showFaceSelector, setShowFaceSelector] = useState(false);
  const [crop, setCrop] = useState<Crop>({
    unit: '%',
    x: 20,
    y: 12,
    width: 60,
    height: 70,
  });
  const [completedCrop, setCompletedCrop] = useState<PixelCrop | null>(null);
  const [detectedFaces, setDetectedFaces] = useState<
    { id: number; x: number; y: number; width: number; height: number }[]
  >([]);
  const cropImgRef = useRef<HTMLImageElement>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [isCentered, setIsCentered] = useState(false);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [hairPreview, setHairPreview] = useState<string | null>(null);
  const [isGeneratingHair, setIsGeneratingHair] = useState(false);
  const [hairError, setHairError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopCamera = () => {
    const activeStream = streamRef.current;
    if (activeStream) {
      activeStream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setStream(null);
    setShowCamera(false);
  };

  // Assign stream to video element when both are ready
  useEffect(() => {
    if (showCamera && stream && videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.onloadedmetadata = () => {
        videoRef.current?.play().catch((e) => {
          console.error('Video play failed:', e);
          setError('비디오 재생을 시작할 수 없습니다.');
        });
      };
    }
  }, [showCamera, stream]);

  // Start camera on mount if no image
  useEffect(() => {
    if (!image && !result && !showCamera) {
      startCamera();
    }
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Detection loop for nose/face centering
  useEffect(() => {
    let animationFrameId: number;

    const detect = async () => {
      if (showCamera && videoRef.current && videoRef.current.readyState === 4) {
        if ('FaceDetector' in window) {
          try {
            const faceDetector = new (window as any).FaceDetector();
            const faces = await faceDetector.detect(videoRef.current);

            if (faces.length > 0) {
              const face = faces[0];
              const { x, y, width, height } = face.boundingBox;
              const centerX = x + width / 2;
              const centerY = y + height / 2;

              const videoWidth = videoRef.current.videoWidth;
              const videoHeight = videoRef.current.videoHeight;

              // Center box: 30% of the screen
              const boxSize = Math.min(videoWidth, videoHeight) * 0.3;
              const left = (videoWidth - boxSize) / 2;
              const top = (videoHeight - boxSize) / 2;
              const right = left + boxSize;
              const bottom = top + boxSize;

              const centered =
                centerX > left && centerX < right && centerY > top && centerY < bottom;

              setIsCentered(centered);
            } else {
              setIsCentered(false);
            }
          } catch (_) {
            setIsCentered(true);
          }
        } else {
          setIsCentered(true);
        }
      }
      animationFrameId = requestAnimationFrame(detect);
    };

    if (showCamera) {
      detect();
    } else {
      setIsCentered(false);
    }

    return () => {
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
      }
    };
  }, [showCamera]);

  const startCamera = async () => {
    setError(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          '이 브라우저는 카메라 기능을 지원하지 않거나, 보안 연결(HTTPS)이 필요합니다.'
        );
      }

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });

      streamRef.current = mediaStream;
      setStream(mediaStream);
      setShowCamera(true);
    } catch (err: any) {
      console.error('Camera Error:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setError('카메라 접근 권한이 거부되었습니다. 브라우저 설정에서 카메라 권한을 허용해주세요.');
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setError('카메라를 찾을 수 없습니다. 장치에 카메라가 연결되어 있는지 확인해주세요.');
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        setError('카메라가 이미 다른 프로그램에서 사용 중일 수 있습니다.');
      } else {
        setError(`카메라 오류: ${err.message || '알 수 없는 오류가 발생했습니다.'}`);
      }
    }
  };

  const handleAnalyze = async (imgToAnalyze?: string) => {
    const targetImage = imgToAnalyze || image;
    if (!targetImage) return;

    setIsAnalyzing(true);
    setError(null);
    try {
      const res = await analyzeFace(targetImage);
      setResult(res);
    } catch (err: any) {
      console.error(err);
      setError(err?.message || '분석 중 오류가 발생했습니다. 다시 촬영하여 시도해주세요.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const capturePhoto = () => {
    if (videoRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoRef.current, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        setOriginalImage(dataUrl);
        setImage(dataUrl);
        setIsFromCamera(true);
        stopCamera();
      }
    }
  };

  const detectFacesInSelector = async (imgEl: HTMLImageElement) => {
    setDetectedFaces([]);
    if (!('FaceDetector' in window)) return;
    try {
      const detector = new (window as any).FaceDetector({ maxDetectedFaces: 12 });
      const faces = await detector.detect(imgEl);
      if (faces && faces.length > 0 && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
        const mapped = faces.map((f: any, idx: number) => {
          const b = f.boundingBox;
          // 헤어스타일 미리보기까지 자연스럽게 담기도록 얼굴 박스 주변에 여유 패딩 추가
          const padX = b.width * 0.45;
          const padTop = b.height * 0.55;
          const padBottom = b.height * 0.35;
          const x = Math.max(0, ((b.x - padX) / imgEl.naturalWidth) * 100);
          const y = Math.max(0, ((b.y - padTop) / imgEl.naturalHeight) * 100);
          const w = Math.min(
            100 - x,
            ((b.width + padX * 2) / imgEl.naturalWidth) * 100
          );
          const h = Math.min(
            100 - y,
            ((b.height + padTop + padBottom) / imgEl.naturalHeight) * 100
          );
          return { id: idx + 1, x, y, width: w, height: h };
        });
        setDetectedFaces(mapped);
        if (mapped.length > 0) {
          setCrop({
            unit: '%',
            x: mapped[0].x,
            y: mapped[0].y,
            width: mapped[0].width,
            height: mapped[0].height,
          });
        }
      }
    } catch (_) {
      // FaceDetector 미지원/오류 시 수동 드래그 선택으로 정상 동작
    }
  };

  const openFaceSelector = (srcImage?: string) => {
    const target = srcImage || originalImage || image;
    if (!target) return;
    setOriginalImage(target);
    setCrop({ unit: '%', x: 20, y: 12, width: 60, height: 70 });
    setCompletedCrop(null);
    setDetectedFaces([]);
    setShowFaceSelector(true);
  };

  const applySelectedFace = () => {
    const imgEl = cropImgRef.current;
    if (!imgEl || !originalImage) return;

    const naturalW = imgEl.naturalWidth;
    const naturalH = imgEl.naturalHeight;
    let sx = 0;
    let sy = 0;
    let sw = naturalW;
    let sh = naturalH;

    if (completedCrop && completedCrop.width > 10 && completedCrop.height > 10) {
      const scaleX = naturalW / imgEl.width;
      const scaleY = naturalH / imgEl.height;
      sx = Math.max(0, Math.round(completedCrop.x * scaleX));
      sy = Math.max(0, Math.round(completedCrop.y * scaleY));
      sw = Math.min(naturalW - sx, Math.round(completedCrop.width * scaleX));
      sh = Math.min(naturalH - sy, Math.round(completedCrop.height * scaleY));
    } else if (crop && crop.width > 5 && crop.height > 5) {
      if (crop.unit === '%') {
        sx = Math.max(0, Math.round((crop.x / 100) * naturalW));
        sy = Math.max(0, Math.round((crop.y / 100) * naturalH));
        sw = Math.min(naturalW - sx, Math.round((crop.width / 100) * naturalW));
        sh = Math.min(naturalH - sy, Math.round((crop.height / 100) * naturalH));
      }
    }

    const canvas = document.createElement('canvas');
    // 고해상도 단체 사진도 빠르게 전송되도록 최대 960px로 적정 리사이즈
    const maxDim = 960;
    const ratio = Math.min(1, maxDim / Math.max(sw, sh));
    canvas.width = Math.max(1, Math.round(sw * ratio));
    canvas.height = Math.max(1, Math.round(sh * ratio));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const croppedUrl = canvas.toDataURL('image/jpeg', 0.92);
      setImage(croppedUrl);
      setResult(null);
      setHairPreview(null);
      setHairError(null);
      setShowFaceSelector(false);
      handleAnalyze(croppedUrl);
    }
  };

  const analyzeFullOriginal = () => {
    if (!originalImage) return;
    setImage(originalImage);
    setResult(null);
    setHairPreview(null);
    setHairError(null);
    setShowFaceSelector(false);
    handleAnalyze(originalImage);
  };

  const handleGenerateHair = async () => {
    if (!image || !result) return;
    setIsGeneratingHair(true);
    setHairError(null);
    try {
      const preview = await generateHairPreview(image, result.stylingAdvice.hair);
      setHairPreview(preview);
    } catch (err: any) {
      console.error(err);
      setHairError(err?.message || '헤어 스타일 이미지 생성 중 오류가 발생했습니다.');
    } finally {
      setIsGeneratingHair(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const dataUrl = event.target?.result as string;
        setIsFromCamera(false);
        setOriginalImage(dataUrl);
        setImage(dataUrl);
        setResult(null);
        setHairPreview(null);
        setHairError(null);
        stopCamera();
        // 업로드 직후 단체 사진에서 원하는 얼굴을 바로 선택할 수 있도록 선택 모달 오픈
        openFaceSelector(dataUrl);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const triggerFileUpload = () => {
    fileInputRef.current?.click();
  };

  const reset = () => {
    setImage(null);
    setOriginalImage(null);
    setIsFromCamera(false);
    setShowFaceSelector(false);
    setResult(null);
    setError(null);
    setHairPreview(null);
    setHairError(null);
    startCamera();
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] font-sans selection:bg-indigo-100">
      <main
        className={cn(
          'pt-6 pb-8 px-6 mx-auto transition-all duration-500 relative',
          result ? 'max-w-[1600px]' : 'max-w-4xl'
        )}
      >
        {/* Top Navigation: MQnet Home (Left) & Refresh (Right) */}
        <div className="absolute top-6 left-6 z-30">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/85 backdrop-blur-md rounded-full border border-gray-200 shadow-sm text-xs font-bold text-gray-600 hover:text-indigo-600 hover:border-indigo-200 transition-colors"
            title="MQnet 홈으로 이동"
          >
            <Home className="w-3.5 h-3.5" />
            <span>MQnet 홈</span>
          </a>
        </div>

        <div className="absolute top-6 right-6 z-30 flex items-center gap-2">
          <button
            onClick={triggerFileUpload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/85 backdrop-blur-md rounded-full border border-gray-200 shadow-sm text-xs font-bold text-gray-600 hover:text-indigo-600 hover:border-indigo-200 transition-colors"
            title="사진 파일 업로드"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>사진 업로드</span>
          </button>
          <button
            onClick={() => window.location.reload()}
            className="p-2 bg-white/80 backdrop-blur-md rounded-full border border-gray-100 shadow-sm text-gray-400 hover:text-indigo-600 transition-colors"
            title="새로고침"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="text-center mb-12 pt-8 sm:pt-0">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center justify-center gap-4 mb-4 flex-wrap"
          >
            {/* Logo Watermark - In Title */}
            <div className="bg-white backdrop-blur-md px-3 py-1.5 rounded-2xl border border-gray-100 shadow-md flex items-center gap-2">
              <div className="w-6 h-6 bg-indigo-600 rounded-lg flex items-center justify-center shadow-lg shadow-indigo-100">
                <Sparkles className="text-white w-3.5 h-3.5" />
              </div>
              <span className="font-bold text-xs tracking-tight text-gray-900">FaceType AI</span>
            </div>

            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">
              실시간 <span className="text-indigo-600">얼굴상</span> 분석
            </h1>
          </motion.div>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="text-gray-500 text-base md:text-lg mx-auto"
          >
            카메라로 당신의 얼굴을 비추어 테토상인지 에겐상인지 확인하고 맞춤 스타일링 조언을 받아보세요.
          </motion.p>
        </div>

        <div
          className={cn(
            'grid gap-6 items-start transition-all duration-500',
            result ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 md:grid-cols-2'
          )}
        >
          {/* Camera Section */}
          <section className="space-y-6">
            <div
              className={cn(
                'relative aspect-[3/4] rounded-3xl overflow-hidden glass transition-all duration-500',
                !showCamera && !image && 'bg-gray-900'
              )}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept="image/*"
                className="hidden"
              />
              {showCamera ? (
                <div className="absolute inset-0 bg-black">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover scale-x-[-1]"
                  />

                  {/* Camera Switch/Reset Button */}
                  <button
                    onClick={reset}
                    className="absolute top-6 right-6 p-3 bg-black/40 text-white rounded-full backdrop-blur-md hover:bg-black/60 transition-all z-20 border border-white/10"
                    title="카메라 재시작"
                  >
                    <RefreshCw className="w-5 h-5" />
                  </button>

                  <div className="absolute bottom-8 left-0 right-0 flex justify-center z-20">
                    <button
                      onClick={capturePhoto}
                      disabled={!isCentered}
                      className={cn(
                        'group relative w-20 h-20 rounded-full p-1 shadow-2xl transition-all scale-105',
                        isCentered ? 'bg-white' : 'bg-gray-200 opacity-50 cursor-not-allowed'
                      )}
                      title="촬영하기"
                    >
                      <div className="w-full h-full rounded-full border-4 border-gray-100 flex items-center justify-center">
                        <div
                          className={cn(
                            'w-14 h-14 rounded-full transition-all group-active:scale-90',
                            isCentered ? 'bg-red-600' : 'bg-gray-400'
                          )}
                        />
                      </div>
                    </button>
                  </div>
                </div>
              ) : image ? (
                <div className="relative h-full">
                  <img
                    src={image}
                    alt="Captured"
                    className={cn(
                      'w-full h-full object-cover',
                      isFromCamera && 'scale-x-[-1]'
                    )}
                  />
                  <div className="absolute inset-0 bg-black/10" />
                  <button
                    onClick={() => openFaceSelector()}
                    className="absolute top-4 left-4 px-3 py-2 bg-black/55 text-white rounded-full backdrop-blur-md hover:bg-indigo-600 transition-colors z-20 flex items-center gap-1.5 text-xs font-bold"
                    title="사진에서 다른 얼굴 선택"
                  >
                    <CropIcon className="w-3.5 h-3.5" />
                    <span>얼굴 선택</span>
                  </button>
                  <button
                    onClick={reset}
                    className="absolute top-4 right-4 p-3 bg-black/50 text-white rounded-full backdrop-blur-md hover:bg-black/70 transition-colors z-20"
                    title="다시 촬영"
                  >
                    <RefreshCw className="w-6 h-6" />
                  </button>
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center text-white bg-gray-900">
                  <Camera className="w-16 h-16 mb-6 text-indigo-400 animate-pulse" />
                  <h3 className="text-xl font-bold mb-2">카메라가 꺼져 있습니다</h3>
                  <p className="text-sm opacity-70 mb-8">실시간 분석을 위해 카메라를 켜주세요</p>
                  <button
                    onClick={startCamera}
                    className="px-8 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-900/20"
                  >
                    카메라 시작하기
                  </button>
                  <button
                    onClick={triggerFileUpload}
                    className="mt-4 text-sm font-bold text-indigo-400 hover:text-indigo-300 transition-colors flex items-center gap-2"
                  >
                    <Info className="w-4 h-4" />
                    또는 사진 업로드하기
                  </button>
                </div>
              )}
            </div>

            {result && (
              <div className="space-y-3">
                {originalImage && (
                  <motion.button
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    onClick={() => openFaceSelector()}
                    className="w-full py-3.5 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-2xl font-bold hover:bg-indigo-100 transition-colors flex items-center justify-center gap-2 shadow-sm"
                  >
                    <Users className="w-5 h-5" />
                    이 사진에서 다른 사람 얼굴 선택
                  </motion.button>
                )}
                <motion.button
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  onClick={reset}
                  className="w-full py-4 bg-white border border-gray-200 text-gray-600 rounded-2xl font-bold hover:bg-gray-50 transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <RefreshCw className="w-5 h-5" />
                  다시 촬영하기
                </motion.button>
              </div>
            )}

            {isAnalyzing && (
              <div className="w-full py-12 flex flex-col items-center justify-center space-y-4 glass rounded-3xl">
                <div className="relative">
                  <div className="w-16 h-16 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
                  <Sparkles className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-indigo-600 w-6 h-6 animate-pulse" />
                </div>
                <div className="text-center">
                  <p className="font-semibold text-indigo-600">AI 정밀 분석 중...</p>
                  <p className="text-gray-400 text-sm">얼굴형과 이목구비를 대조하고 있습니다</p>
                </div>
              </div>
            )}

            {error && (
              <div className="p-6 bg-red-50 border border-red-100 rounded-3xl flex flex-col items-center gap-4 text-red-600 text-center">
                <AlertCircle className="w-10 h-10 opacity-50" />
                <div className="space-y-1">
                  <p className="font-bold">오류가 발생했습니다</p>
                  <p className="text-sm opacity-80 leading-relaxed">{error}</p>
                  <p className="text-[11px] opacity-60 mt-2">
                    카메라 문제인 경우 브라우저 주소창의 카메라 아이콘에서 권한을 허용해주세요.
                  </p>
                </div>
                <button
                  onClick={startCamera}
                  className="px-6 py-2 bg-red-600 text-white rounded-xl font-bold text-sm hover:bg-red-700 transition-colors shadow-lg shadow-red-200"
                >
                  다시 시도하기
                </button>
                <button
                  onClick={triggerFileUpload}
                  className="text-sm font-bold text-red-400 hover:text-red-500 underline"
                >
                  사진 직접 업로드하기
                </button>
              </div>
            )}
          </section>

          {/* Result Section - Analysis */}
          <section className={cn('min-h-[500px]', !result && 'lg:col-span-1')}>
            <AnimatePresence mode="wait">
              {result ? (
                <motion.div
                  key="result-analysis"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-6"
                >
                  <div
                    className={cn(
                      'p-8 rounded-3xl glass relative overflow-hidden h-full',
                      result.type === 'TETO' ? 'bg-indigo-50/50' : 'bg-emerald-50/50'
                    )}
                  >
                    <div className="relative z-10">
                      <div className="flex items-center justify-between mb-6">
                        <span
                          className={cn(
                            'px-4 py-1.5 rounded-full text-sm font-bold tracking-wider uppercase',
                            result.type === 'TETO'
                              ? 'bg-indigo-600 text-white'
                              : 'bg-emerald-600 text-white'
                          )}
                        >
                          {result.type === 'TETO' ? '테토상 (Teto)' : '에겐상 (Egen)'}
                        </span>
                        <div className="flex items-center gap-2 bg-white/80 px-3 py-1 rounded-full border border-white/50 shadow-sm">
                          <span className="text-xs font-bold text-gray-400">AI 확신도</span>
                          <span className="font-bold text-gray-900">{result.confidence}%</span>
                        </div>
                      </div>

                      {result.is_mock && (
                        <div className="mb-4 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                          ⚠️ 현재 데모(대체) 모드 결과입니다. ({result.error_message || 'GEMINI_API_KEY 확인 필요'})
                        </div>
                      )}

                      <h2 className="text-3xl font-bold mb-4 tracking-tight">
                        당신은{' '}
                        {result.type === 'TETO'
                          ? '시크하고 세련된 테토상'
                          : '부드럽고 친근한 에겐상'}
                        입니다!
                      </h2>

                      <p className="text-gray-600 leading-relaxed mb-6 text-lg">
                        {result.description}
                      </p>

                      {typeof result.tetoScore === 'number' && typeof result.egenScore === 'number' && (
                        <div className="mb-6 p-4 bg-white/75 rounded-2xl border border-white/60 shadow-sm">
                          <div className="flex items-center justify-between text-xs font-bold mb-2">
                            <span className="text-indigo-600">테토상 {result.tetoScore}%</span>
                            <span className="text-emerald-600">에겐상 {result.egenScore}%</span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-emerald-100 overflow-hidden flex">
                            <div
                              className="h-full bg-indigo-600 transition-all duration-700"
                              style={{ width: `${result.tetoScore}%` }}
                            />
                            <div
                              className="h-full bg-emerald-500 transition-all duration-700"
                              style={{ width: `${result.egenScore}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 mb-4">
                        {result.traits.map((trait, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-3 p-4 bg-white/60 rounded-2xl border border-white/50 shadow-sm"
                          >
                            <span className="font-semibold text-gray-500 text-sm shrink-0">
                              {trait.label}
                            </span>
                            <span className="font-bold text-gray-900 text-right text-sm">
                              {trait.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </motion.div>
              ) : (
                !isAnalyzing && (
                  <motion.div
                    key="placeholder"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="h-full flex flex-col items-center p-8 text-center border-2 border-dashed border-gray-200 rounded-3xl bg-gray-50/50"
                  >
                    <div className="w-16 h-16 bg-white rounded-full shadow-sm flex items-center justify-center mb-6">
                      <Camera className="text-gray-300 w-8 h-8" />
                    </div>
                    <h3 className="text-xl font-bold text-gray-400 mb-2">
                      카메라로 얼굴을 촬영해주세요
                    </h3>

                    {image && !isAnalyzing && (
                      <div className="w-full flex flex-col items-center gap-6 my-4">
                        <button
                          onClick={() => handleAnalyze()}
                          className="w-full max-w-xs py-4 rounded-2xl font-bold text-lg bg-gradient-to-r from-indigo-600 to-violet-600 text-white hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-[0_10px_30px_rgba(79,70,229,0.4)]"
                        >
                          <Sparkles className="w-6 h-6 animate-pulse" />
                          분석하기
                        </button>

                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="flex flex-col items-center gap-1"
                        >
                          <div className="flex items-center gap-2 text-indigo-600">
                            <CheckCircle2 className="w-4 h-4" />
                            <span className="font-bold text-sm">사진 촬영 완료!</span>
                          </div>
                          <p className="text-[11px] text-gray-400">
                            위 버튼을 눌러 분석을 시작하세요
                          </p>
                        </motion.div>
                      </div>
                    )}

                    {!image && (
                      <p className="text-gray-400 text-sm max-w-[240px] mb-6">
                        촬영 즉시 AI가 당신의 얼굴상을 분석해드립니다.
                      </p>
                    )}

                    {/* Footer Info inside the card */}
                    <div className="mt-auto pt-6 border-t border-gray-100 w-full">
                      <p className="text-[11px] text-gray-400 leading-relaxed font-medium">
                        © FaceType AI · BaseSaasApp. 본 서비스는 재미를 위한 분석 도구입니다.
                        <br />
                        실시간 영상은 분석용으로만 사용되며 저장되지 않습니다.
                      </p>
                    </div>

                    {showCamera && (
                      <div className="w-full mt-6 py-4 rounded-2xl font-bold text-lg bg-gray-50 border border-gray-200 text-gray-400 flex items-center justify-center gap-2 opacity-50">
                        <Sparkles className="w-6 h-6" />
                        분석 대기 중...
                      </div>
                    )}
                  </motion.div>
                )
              )}
            </AnimatePresence>
          </section>

          {/* Result Section - Styling Advice */}
          {result && (
            <motion.section
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="space-y-6"
            >
              <div className="p-8 rounded-3xl glass bg-white/50 h-full relative">
                <div className="space-y-6">
                  <div className="flex items-center justify-between px-1">
                    <h4 className="font-bold text-sm text-gray-400 uppercase tracking-widest flex items-center gap-2">
                      <Wand2 className="w-4 h-4" />
                      맞춤 스타일링 조언
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    <div className="p-5 bg-white rounded-2xl shadow-sm border border-gray-100 flex gap-4">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center shrink-0">
                        <Shirt className="text-indigo-600 w-5 h-5" />
                      </div>
                      <div>
                        <h5 className="font-bold text-gray-900 text-sm mb-1">패션 스타일</h5>
                        <p className="text-gray-600 text-sm leading-relaxed">
                          {result.stylingAdvice.fashion}
                        </p>
                      </div>
                    </div>

                    <div className="p-5 bg-white rounded-2xl shadow-sm border border-gray-100 flex gap-4">
                      <div className="w-10 h-10 rounded-xl bg-pink-50 flex items-center justify-center shrink-0">
                        <Heart className="text-pink-600 w-5 h-5" />
                      </div>
                      <div>
                        <h5 className="font-bold text-gray-900 text-sm mb-1">메이크업 포인트</h5>
                        <p className="text-gray-600 text-sm leading-relaxed">
                          {result.stylingAdvice.makeup}
                        </p>
                      </div>
                    </div>

                    <div className="p-5 bg-white rounded-2xl shadow-sm border border-gray-100 flex gap-4">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0">
                        <Scissors className="text-emerald-600 w-5 h-5" />
                      </div>
                      <div>
                        <h5 className="font-bold text-gray-900 text-sm mb-1">추천 헤어</h5>
                        <p className="text-gray-600 text-sm leading-relaxed">
                          {result.stylingAdvice.hair}
                        </p>
                      </div>
                    </div>

                    <div className="p-5 bg-white rounded-2xl shadow-sm border border-gray-100 flex gap-4">
                      <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center shrink-0">
                        <Sparkles className="text-amber-600 w-5 h-5" />
                      </div>
                      <div>
                        <h5 className="font-bold text-gray-900 text-sm mb-1">분위기 연출</h5>
                        <p className="text-gray-600 text-sm leading-relaxed">
                          {result.stylingAdvice.vibe}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.section>
          )}

          {/* Result Section - Hair Preview (Column 4) */}
          {image && result && (
            <motion.section
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="space-y-6"
            >
              <div className="flex items-center justify-between px-1">
                <h4 className="font-bold text-sm text-gray-400 uppercase tracking-widest flex items-center gap-2">
                  <Scissors className="w-4 h-4" />
                  헤어 스타일 미리보기
                </h4>
              </div>

              <div className="relative aspect-[3/4] rounded-3xl overflow-hidden glass bg-gray-100 group">
                {hairPreview ? (
                  <img
                    src={hairPreview}
                    alt="Hair Preview"
                    className="w-full h-full object-cover"
                  />
                ) : isGeneratingHair ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center bg-white/80 backdrop-blur-sm">
                    <Loader2 className="w-10 h-10 text-indigo-600 animate-spin mb-4" />
                    <p className="font-bold text-indigo-600">AI 헤어 디자이너가 작업 중...</p>
                    <p className="text-xs text-gray-400 mt-2">약 10~20초 정도 소요될 수 있습니다</p>
                  </div>
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
                    <div className="w-16 h-16 bg-white rounded-full shadow-sm flex items-center justify-center mb-4">
                      <Wand2 className="text-indigo-400 w-8 h-8" />
                    </div>
                    <p className="text-gray-500 text-sm mb-6">
                      추천 헤어스타일이 적용된
                      <br />
                      모습을 미리 확인해보세요!
                    </p>
                    <button
                      onClick={handleGenerateHair}
                      className="px-6 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200"
                    >
                      미리보기 생성하기
                    </button>
                  </div>
                )}

                {hairError && !isGeneratingHair && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-red-50/90 backdrop-blur-sm">
                    <AlertCircle className="w-8 h-8 text-red-500 mb-2" />
                    <p className="text-red-600 text-sm font-medium">{hairError}</p>
                    <button
                      onClick={handleGenerateHair}
                      className="mt-4 text-xs font-bold text-red-600 underline"
                    >
                      다시 시도
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Info moved to Column 4 */}
              <div className="mt-auto pt-6 border-t border-gray-100 w-full">
                <p className="text-[11px] text-gray-400 leading-relaxed font-medium">
                  © FaceType AI · BaseSaasApp. 본 서비스는 재미를 위한 분석 도구입니다.
                  <br />
                  실시간 영상은 분석용으로만 사용되며 저장되지 않습니다.
                </p>
              </div>
            </motion.section>
          )}
        </div>
      </main>

      {/* Multi-person Face Selector Modal */}
      <AnimatePresence>
        {showFaceSelector && originalImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-gray-900 text-base">
                      분석할 얼굴 영역 선택
                    </h3>
                    <p className="text-xs text-gray-500">
                      여러 명이 있는 사진에서 분석하고 싶은 사람의 얼굴을 드래그해 선택하세요.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowFaceSelector(false)}
                  className="p-2 rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition-colors"
                  title="닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {detectedFaces.length > 0 && (
                <div className="px-6 py-2.5 bg-indigo-50/70 border-b border-indigo-100 flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-indigo-700">
                    자동 감지된 얼굴 ({detectedFaces.length}명):
                  </span>
                  {detectedFaces.map((face) => (
                    <button
                      key={face.id}
                      onClick={() =>
                        setCrop({
                          unit: '%',
                          x: face.x,
                          y: face.y,
                          width: face.width,
                          height: face.height,
                        })
                      }
                      className="px-3 py-1 rounded-full bg-white border border-indigo-200 text-xs font-bold text-indigo-700 hover:bg-indigo-600 hover:text-white transition-colors shadow-xs"
                    >
                      사람 {face.id}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-auto p-6 bg-gray-950 flex items-center justify-center">
                <ReactCrop
                  crop={crop}
                  onChange={(_, percentCrop) => setCrop(percentCrop)}
                  onComplete={(pixelCrop) => setCompletedCrop(pixelCrop)}
                  minWidth={40}
                  minHeight={40}
                >
                  <img
                    ref={cropImgRef}
                    src={originalImage}
                    alt="Select face"
                    onLoad={(e) => detectFacesInSelector(e.currentTarget)}
                    className="max-h-[58vh] max-w-full object-contain rounded-lg select-none"
                  />
                </ReactCrop>
              </div>

              <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                <button
                  onClick={analyzeFullOriginal}
                  className="px-4 py-2.5 rounded-xl bg-white border border-gray-200 text-gray-700 font-bold text-sm hover:bg-gray-100 transition-colors"
                >
                  전체 사진 그대로 분석
                </button>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowFaceSelector(false)}
                    className="px-4 py-2.5 rounded-xl text-gray-500 font-bold text-sm hover:bg-gray-200/60 transition-colors"
                  >
                    취소
                  </button>
                  <button
                    onClick={applySelectedFace}
                    className="px-6 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 flex items-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    선택한 얼굴 분석하기
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
