/* apps/rent3_promo/frontend/audio_guide.js — Web Audio API 잔잔한 배경음 + Web Speech API 한국어 탭별 음성 안내 모듈.
 *
 * 특징:
 *   - 외부 음원/저작권 부담 0: Web Audio API로 잔잔한 로파이 피아노·패드 코드 진행을 실시간 합성한다.
 *   - 기본 ON 상태: 처음 방문 시 음성안내가 켜져 있으며, 사용자가 직접 끄면 localStorage에 OFF를 기억한다.
 *   - 브라우저 자동재생(Autoplay) 정책 대응: 즉시 재생을 시도하고, 브라우저가 첫 제스처 전 소리를 막은 경우 화면의 첫 터치·클릭 즉시 자연스럽게 음성과 배경음을 시작한다.
 *   - 오토 덕킹(Auto-Ducking): 음성 안내가 재생될 때 배경음 볼륨을 부드럽게 낮추고, 끝나면 복원한다.
 *   - 백그라운드 자동 일시정지: 다른 앱/탭으로 전환 시 소리·음성을 즉시 멈춘다.
 */
(function () {
  "use strict";

  const PREF_ON_KEY = "rent3_promo_audio_on_v1";
  const PREF_DISMISS_KEY = "rent3_promo_audio_banner_dismissed_v1";

  const TAB_SCRIPTS = {
    registry: {
      title: "🛡️ AI 서류 진단",
      text: "임대차 안심 허브에 오신 것을 환영합니다. 계약 전 등기부등본, 건축물대장, 토지대장을 올리시면 AI가 위험 요소를 무료로 진단해 드립니다.",
      chimeHz: 523.25, // C5
    },
    calc: {
      title: "🧮 무료 계산기",
      text: "무료 임대차 계산기입니다. 재계약 5% 인상 상한, 전월세 전환율, 연말정산 월세 환급액을 간편하게 계산해 보세요.",
      chimeHz: 587.33, // D5
    },
    guide: {
      title: "📋 계약 · 법령 가이드",
      text: "계약과 법령 가이드입니다. 계약 전 체크리스트부터 주택임대차보호법, 입주 후 확정일자 절차까지 한눈에 정리했습니다.",
      chimeHz: 659.25, // E5
    },
    fun: {
      title: "🎮 관상 · 예방 게임",
      text: "잠깐 쉬어가는 코너입니다. 무료 AI 관상과 얼굴 분석, 그리고 전세사기 예방 퀴즈와 미니 게임을 즐겨 보세요.",
      chimeHz: 698.46, // F5
    },
    demo: {
      title: "🚀 Rent3 스마트 체험",
      text: "Rent3 스마트 임대차 체험 화면입니다. 중개보수 없는 안전 직거래와 자동 월세 관리를 직접 시현해 보세요.",
      chimeHz: 783.99, // G5
    },
  };

  // 잔잔한 Cmaj9 -> Am9 -> Fmaj9 -> G6 코드 진행 (Hz)
  const CHORDS = [
    [261.63, 329.63, 392.00, 493.88, 587.33], // Cmaj9
    [220.00, 261.63, 329.63, 392.00, 493.88], // Am9
    [174.61, 220.00, 261.63, 329.63, 392.00], // Fmaj9
    [196.00, 246.94, 293.66, 329.63, 392.00], // G6
  ];

  const NORMAL_GAIN = 0.085;
  const DUCKED_GAIN = 0.028;

  let enabled = true;
  let bgmMuted = false;
  let currentTab = "registry";
  let audioCtx = null;
  let masterGain = null;
  let loopTimer = null;
  let chordStep = 0;
  let koVoice = null;
  let speaking = false;
  let hasSpokenInitial = false;
  let gestureBound = false;

  function pickKoreanVoice() {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const ko = voices.filter((v) => String(v.lang || "").toLowerCase().startsWith("ko"));
    if (!ko.length) return null;
    return (
      ko.find((v) => /google|natural|heami|sunhi|yuna|sora/i.test(v.name || "")) ||
      ko[0]
    );
  }

  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
      masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function setTargetGain(val, rampSec) {
    if (!audioCtx || !masterGain) return;
    const now = audioCtx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, val), now + (rampSec || 0.35));
    } catch (_) {}
  }

  function playNote(freq, startOffset, duration, peak, waveType) {
    if (!audioCtx || !masterGain) return;
    const now = audioCtx.currentTime + startOffset;
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const g = audioCtx.createGain();

    osc.type = waveType || "sine";
    osc.frequency.setValueAtTime(freq, now);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1150, now);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(g);
    g.connect(masterGain);

    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  function playSoftChime(freq) {
    if (!enabled || bgmMuted) return;
    if (!ensureAudioCtx()) return;
    playNote(freq, 0.0, 0.9, 0.22, "sine");
    playNote(freq * 1.5, 0.11, 1.0, 0.11, "triangle");
  }

  function scheduleChordBar() {
    if (!enabled || bgmMuted || document.hidden) return;
    if (!ensureAudioCtx()) return;
    const chord = CHORDS[chordStep % CHORDS.length];
    chordStep += 1;

    // 부드러운 패드 코드 (저음 + 화음)
    playNote(chord[0] / 2, 0.0, 3.5, 0.24, "sine");
    playNote(chord[1], 0.05, 3.4, 0.14, "sine");
    playNote(chord[2], 0.12, 3.3, 0.12, "triangle");

    // 잔잔한 오르골/피아노 아르페지오
    playNote(chord[3], 0.55, 1.8, 0.11, "sine");
    playNote(chord[4], 1.45, 1.8, 0.09, "sine");
    playNote(chord[2] * 2, 2.35, 1.4, 0.06, "sine");
  }

  function startBgm() {
    if (bgmMuted) {
      setTargetGain(0.0001, 0.2);
      return;
    }
    if (!ensureAudioCtx()) return;
    setTargetGain(speaking ? DUCKED_GAIN : NORMAL_GAIN, 0.5);
    if (!loopTimer) {
      scheduleChordBar();
      loopTimer = setInterval(scheduleChordBar, 3500);
    }
  }

  function stopBgm() {
    if (loopTimer) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
    setTargetGain(0.0001, 0.25);
  }

  function stopSpeech() {
    speaking = false;
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    if (enabled && !bgmMuted) setTargetGain(NORMAL_GAIN, 0.4);
  }

  function speakForTab(tabName) {
    const info = TAB_SCRIPTS[tabName] || TAB_SCRIPTS.registry;
    updateCaption(info);
    if (!enabled) return;

    playSoftChime(info.chimeHz);
    if (!("speechSynthesis" in window)) return;

    try { window.speechSynthesis.cancel(); } catch (_) {}
    const utter = new SpeechSynthesisUtterance(info.text);
    utter.lang = "ko-KR";
    utter.rate = 0.98;
    utter.pitch = 1.02;
    utter.volume = 0.95;
    if (!koVoice) koVoice = pickKoreanVoice();
    if (koVoice) utter.voice = koVoice;

    utter.onstart = () => {
      speaking = true;
      hasSpokenInitial = true;
      if (enabled && !bgmMuted) setTargetGain(DUCKED_GAIN, 0.25);
    };
    const restore = () => {
      speaking = false;
      if (enabled && !bgmMuted) setTargetGain(NORMAL_GAIN, 0.5);
    };
    utter.onend = restore;
    utter.onerror = restore;

    try {
      window.speechSynthesis.speak(utter);
    } catch (_) {
      restore();
    }
  }

  function updateCaption(info) {
    const cap = document.getElementById("audioGuideCaption");
    if (cap && info) {
      cap.textContent = info.text;
    }
  }

  function renderUi() {
    const topBtn = document.getElementById("btnAudioGuide");
    const bar = document.getElementById("audioGuideBar");
    const inviteRow = document.getElementById("audioGuideInvite");
    const activeRow = document.getElementById("audioGuideActive");
    const bgmBtn = document.getElementById("btnAudioBgmToggle");

    if (topBtn) {
      topBtn.textContent = enabled ? "🔊 음성안내 ON" : "🔇 음성안내";
      topBtn.classList.toggle("btn-chip--audio-on", enabled);
      topBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
    }

    if (bgmBtn) {
      bgmBtn.textContent = bgmMuted ? "🎵 배경음 켜기" : "🎵 배경음 끄기";
    }

    const info = TAB_SCRIPTS[currentTab] || TAB_SCRIPTS.registry;
    updateCaption(info);

    if (bar && inviteRow && activeRow) {
      if (enabled) {
        bar.style.display = "block";
        inviteRow.style.display = "none";
        activeRow.style.display = "flex";
      } else {
        let dismissed = false;
        try { dismissed = sessionStorage.getItem(PREF_DISMISS_KEY) === "1"; } catch (_) {}
        if (dismissed) {
          bar.style.display = "none";
        } else {
          bar.style.display = "block";
          inviteRow.style.display = "flex";
          activeRow.style.display = "none";
        }
      }
    }
  }

  function enable(tabName) {
    if (tabName) currentTab = tabName;
    enabled = true;
    try { localStorage.setItem(PREF_ON_KEY, "1"); } catch (_) {}
    startBgm();
    renderUi();
    speakForTab(currentTab);
  }

  function disable() {
    enabled = false;
    try { localStorage.setItem(PREF_ON_KEY, "0"); } catch (_) {}
    stopSpeech();
    stopBgm();
    renderUi();
  }

  function bindAutoplayUnlock() {
    if (gestureBound) return;
    gestureBound = true;
    const unlock = (ev) => {
      if (!enabled) {
        cleanup();
        return;
      }
      const target = ev && ev.target;
      if (target && target.closest && target.closest("#btnAudioGuide, #btnAudioGuideOff")) {
        cleanup();
        return;
      }
      cleanup();
      startBgm();
      // 탭 버튼 클릭이면 onTabChange가 즉시 해당 탭 음성을 읽으므로 중복 재생 방지
      const isTabClick = Boolean(target && target.closest && target.closest(".bottom-nav button, [data-tab]"));
      if (!hasSpokenInitial && !isTabClick) {
        speakForTab(currentTab);
      }
    };
    const cleanup = () => {
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
    };
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
  }

  function toggle() {
    if (enabled) disable();
    else enable(currentTab);
  }

  function onTabChange(tabName) {
    if (!tabName || !TAB_SCRIPTS[tabName]) return;
    currentTab = tabName;
    updateCaption(TAB_SCRIPTS[tabName]);
    if (enabled) {
      startBgm();
      speakForTab(tabName);
    }
  }

  function init(initialTab) {
    if (initialTab && TAB_SCRIPTS[initialTab]) currentTab = initialTab;
    try {
      enabled = localStorage.getItem(PREF_ON_KEY) !== "0";
    } catch (_) {
      enabled = true;
    }
    if ("speechSynthesis" in window) {
      koVoice = pickKoreanVoice();
      window.speechSynthesis.addEventListener("voiceschanged", () => {
        koVoice = pickKoreanVoice();
      });
    }

    const topBtn = document.getElementById("btnAudioGuide");
    if (topBtn) topBtn.addEventListener("click", toggle);

    const startBtn = document.getElementById("btnAudioGuideStart");
    if (startBtn) startBtn.addEventListener("click", () => enable(currentTab));

    const dismissBtn = document.getElementById("btnAudioGuideDismiss");
    if (dismissBtn) {
      dismissBtn.addEventListener("click", () => {
        try { sessionStorage.setItem(PREF_DISMISS_KEY, "1"); } catch (_) {}
        renderUi();
      });
    }

    const replayBtn = document.getElementById("btnAudioReplay");
    if (replayBtn) replayBtn.addEventListener("click", () => speakForTab(currentTab));

    const bgmBtn = document.getElementById("btnAudioBgmToggle");
    if (bgmBtn) {
      bgmBtn.addEventListener("click", () => {
        bgmMuted = !bgmMuted;
        if (bgmMuted) stopBgm();
        else if (enabled) startBgm();
        renderUi();
      });
    }

    const offBtn = document.getElementById("btnAudioGuideOff");
    if (offBtn) offBtn.addEventListener("click", disable);

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopSpeech();
        stopBgm();
      } else if (enabled && !bgmMuted) {
        startBgm();
      }
    });

    renderUi();
    if (enabled) {
      // 브라우저 자동재생이 허용된 환경에서는 즉시 시작하고, 차단된 환경에서는 첫 터치/클릭 시 자연스럽게 개시한다.
      bindAutoplayUnlock();
      try {
        startBgm();
        speakForTab(currentTab);
      } catch (_) {}
    }
  }

  window.Rent3PromoAudio = {
    init,
    onTabChange,
    enable,
    disable,
    toggle,
    isEnabled: () => enabled,
    scripts: TAB_SCRIPTS,
  };
})();
