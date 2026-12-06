import {
  FilesetResolver,
  HandLandmarker,
  ImageSegmenter,
} from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

const WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const SEG_MODEL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

const state = {
  handsReady: false,
  segReady: false,
  cutoutEnabled: true,
  landmarks: [],
  segCanvas: null,
  error: null,
  _initialized: false,
};

let handLandmarker = null;
let imageSegmenter = null;
let videoEl = null;
let statusCb = null;

let segCtx = null;
let maskCanvas = null;
let maskCtx = null;
let maskImgData = null;

let lastVideoTime = -1;
let lastTimestamp = 0;
let segFrameCounter = 0;

function updateStatus(text, isReady = false) {
  if (typeof statusCb === 'function') statusCb(text, isReady);
}

async function createWithFallback(factory) {
  try {
    return await factory('GPU');
  } catch (gpuErr) {
    console.warn('[IronManVision] GPU delegate failed, falling back to CPU:', gpuErr);
    return await factory('CPU');
  }
}

function renderSegmentationMask(result, video) {
  if (!segCtx || !result || !result.confidenceMasks || result.confidenceMasks.length === 0) {
    return;
  }
  const mask =
    result.confidenceMasks.length > 1
      ? result.confidenceMasks[1]
      : result.confidenceMasks[0];

  const mw = mask.width;
  const mh = mask.height;
  if (!mw || !mh) return;

  if (!maskCanvas || maskCanvas.width !== mw || maskCanvas.height !== mh) {
    maskCanvas = document.createElement('canvas');
    maskCanvas.width = mw;
    maskCanvas.height = mh;
    maskCtx = maskCanvas.getContext('2d');
    maskImgData = maskCtx.createImageData(mw, mh);
  }

  const floatData = mask.getAsFloat32Array();
  const pixels = maskImgData.data;
  const len = floatData.length;
  for (let i = 0; i < len; i++) {
    const v = floatData[i];
    // 부드러운 경계 (0.25 ~ 0.75 구간을 0 ~ 255 알파로 매핑)
    let a = 0;
    if (v > 0.25) {
      a = v >= 0.75 ? 255 : Math.round(((v - 0.25) / 0.5) * 255);
    }
    const p = i * 4;
    pixels[p] = 255;
    pixels[p + 1] = 255;
    pixels[p + 2] = 255;
    pixels[p + 3] = a;
  }
  maskCtx.putImageData(maskImgData, 0, 0);

  const cw = state.segCanvas.width;
  const ch = state.segCanvas.height;
  segCtx.save();
  segCtx.clearRect(0, 0, cw, ch);
  segCtx.filter = 'blur(2px)';
  segCtx.drawImage(maskCanvas, 0, 0, cw, ch);
  segCtx.filter = 'none';
  segCtx.globalCompositeOperation = 'source-in';
  segCtx.drawImage(video, 0, 0, cw, ch);
  segCtx.restore();

  if (!state.segReady) {
    state.segReady = true;
    updateStatus('✅ 손 인식 + 인물 분리 활성', true);
  }
}

function tick() {
  if (
    videoEl &&
    videoEl.readyState >= 2 &&
    videoEl.videoWidth > 0 &&
    videoEl.videoHeight > 0
  ) {
    const vt = videoEl.currentTime;
    if (vt !== lastVideoTime) {
      lastVideoTime = vt;
      const now = performance.now();
      const ts = now > lastTimestamp ? now : lastTimestamp + 1;
      lastTimestamp = ts;

      if (handLandmarker) {
        try {
          const handRes = handLandmarker.detectForVideo(videoEl, ts);
          state.landmarks = handRes && handRes.landmarks ? handRes.landmarks : [];
        } catch (err) {
          console.warn('[IronManVision] Hand detect error:', err);
        }
      }

      // 인물 분리는 매 프레임 또는 격프레임으로 처리 (손 인식 우선)
      if (imageSegmenter && state.cutoutEnabled) {
        segFrameCounter++;
        if (segFrameCounter % 2 === 1 || !state.segReady) {
          let segRes = null;
          try {
            segRes = imageSegmenter.segmentForVideo(videoEl, ts);
            renderSegmentationMask(segRes, videoEl);
          } catch (err) {
            console.warn('[IronManVision] Segment error:', err);
          } finally {
            if (segRes && typeof segRes.close === 'function') {
              segRes.close();
            }
          }
        }
      }
    }
  }
  requestAnimationFrame(tick);
}

async function init(videoElement, options = {}) {
  if (state._initialized) return;
  state._initialized = true;
  videoEl = videoElement;
  statusCb = options.onStatus || null;

  state.segCanvas = document.createElement('canvas');
  state.segCanvas.width = 640;
  state.segCanvas.height = 480;
  segCtx = state.segCanvas.getContext('2d');

  try {
    updateStatus('🤖 AI 손 인식 모델 로딩 중...', false);
    const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);

    handLandmarker = await createWithFallback((delegate) =>
      HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL,
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      })
    );
    state.handsReady = true;
    updateStatus('✅ 손 인식 활성 · 인물 분리 로딩 중...', true);

    requestAnimationFrame(tick);

    // 인물 분리 모델은 비동기로 이어서 로드 (실패해도 손 인식은 계속 동작)
    try {
      imageSegmenter = await createWithFallback((delegate) =>
        ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SEG_MODEL,
            delegate,
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        })
      );
    } catch (segErr) {
      console.warn('[IronManVision] ImageSegmenter init failed:', segErr);
      updateStatus('✅ 손 인식 활성 (기본 카메라 모드)', true);
    }
  } catch (err) {
    console.error('[IronManVision] Init error:', err);
    state.error = err;
    updateStatus('⚠️ AI 모델 로드 실패 (새로고침 필요)', false);
  }
}

window.IronManVision = {
  state,
  init,
  setCutoutEnabled(enabled) {
    state.cutoutEnabled = !!enabled;
  },
};
