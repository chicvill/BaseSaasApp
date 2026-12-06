/** 
240527 아이언맨 그림파일 추가
240528 성공, 실패, 시작 효과음 추가
240529 코드정리, 그림파일이 손 따라다니게 변경, 점수, 타이머실행, 게임 끝내기 
240623 랭킹표시, 게임 종료 후 재시작, 1등 이미지 캡쳐 후 표시 


추가할것 ball에 다른 점수, x 표시 더 넣기, 랭킹표시
오류수정 오른손만 원안에 인식해도 시작됨.
아이디어 색깔 다른 ball로 2인용 게임 만들기
**/

let video, model, d, lh, rh, handImageLeft, handImageRight, startSound, successSound, failureSound, interval;
let ironmanBg = null;
let segCanvas = null;
let segCtx = null;
let selfieSegmentation = null;
let segReady = false;
let segSending = false;
let cutoutEnabled = true;

let stats = false;
let timerStarted = false;
let counter = 3;
const TIME_LIMIT = 20;
let timer = TIME_LIMIT;
let startTime = 0;
// let score = 0;
let ball = [];
let b_ball = [];
let ball_num = 6;
let r = 300;
let total_score = 0;

function preload() {
  soundFormats('mp3');

  ironmanBg = loadImage('ironman_ad_bg.jpg', () => {}, () => { ironmanBg = null; });
  handImageLeft = loadImage('hand_icon_left.png'); // 왼손 이미지
  handImageRight = loadImage('hand_icon_right.png'); // 오른손 이미지

  startSound = loadSound('start.mp3');
  successSound = loadSound('success.mp3');
  failureSound = loadSound('failure.mp3');

  startSound.playMode('untilDone');
  successSound.playMode('restart');
  failureSound.playMode('restart');
}

function setup() {
  // 로컬스토리지 초기화
  localStorage.removeItem('scores');
  localStorage.removeItem('savedGameImage');
  let canvas = createCanvas(1080, 810);
  canvas.parent('canvas-container');
  frameRate(60);
  video = createCapture(VIDEO, () => {
    handsfree.start();
    initSelfieSegmentation();
  });
  // video.size(640,480);
  video.hide();
  handsfree = new Handsfree({
    showDebug: false, // Comment this out to hide the default webcam feed with landmarks
    hands: true,
    maxNumHands: 2,
    setup: {
      video: {
        $el: video.elt,
      },
    },
  });

  // ball 생성할때 안겹치는 x, y 지정해서 생성
  for (let i = 0; i < ball_num; i++) {
    let pos = get_pos(ball);
    let text = i == ball_num - 1 ? 'X' : 'O';
    ball.push(new Ball(pos[0], pos[1], text));
  }
}

function initSelfieSegmentation() {
  segCanvas = document.createElement('canvas');
  segCanvas.width = 640;
  segCanvas.height = 480;
  segCtx = segCanvas.getContext('2d');

  const badge = document.getElementById('segStatusBadge');
  const btn = document.getElementById('btnToggleCutout');
  if (btn) {
    btn.addEventListener('click', () => {
      cutoutEnabled = !cutoutEnabled;
      btn.textContent = cutoutEnabled ? '🎭 배경 제거: ON' : '📷 배경 제거: OFF';
    });
  }

  if (typeof SelfieSegmentation === 'undefined') {
    if (badge) badge.textContent = '📷 기본 카메라 모드';
    return;
  }

  try {
    selfieSegmentation = new SelfieSegmentation({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`,
    });
    selfieSegmentation.setOptions({ modelSelection: 1, selfieMode: false });
    selfieSegmentation.onResults((results) => {
      if (!segCtx || !results || !results.segmentationMask || !results.image) return;
      const cw = segCanvas.width;
      const ch = segCanvas.height;
      segCtx.save();
      segCtx.clearRect(0, 0, cw, ch);
      // 부드러운 인물 경계 마스크 적용
      segCtx.filter = 'blur(2px)';
      segCtx.drawImage(results.segmentationMask, 0, 0, cw, ch);
      segCtx.filter = 'none';
      segCtx.globalCompositeOperation = 'source-in';
      segCtx.drawImage(results.image, 0, 0, cw, ch);
      segCtx.restore();
      if (!segReady) {
        segReady = true;
        if (badge) {
          badge.textContent = '✅ 인물 분리 활성 (아이언맨 배경)';
          badge.classList.add('is-ready');
        }
      }
    });

    const pump = async () => {
      if (
        cutoutEnabled &&
        selfieSegmentation &&
        video &&
        video.elt &&
        video.elt.readyState >= 2 &&
        !segSending
      ) {
        segSending = true;
        try {
          await selfieSegmentation.send({ image: video.elt });
        } catch (_) {}
        segSending = false;
      }
      requestAnimationFrame(pump);
    };
    requestAnimationFrame(pump);
  } catch (err) {
    console.warn('SelfieSegmentation init error:', err);
    if (badge) badge.textContent = '📷 기본 카메라 모드';
  }
}

function drawIronManAdBackdrop() {
  // 1) 영화 아이언맨 포스터 스타일 배경 이미지
  if (ironmanBg && ironmanBg.width > 0) {
    push();
    imageMode(CORNER);
    image(ironmanBg, 0, 0, width, height);
    pop();
  } else {
    background(12, 10, 18);
  }

  // 2) 움직이는 J.A.R.V.I.S. 홀로그램 아크 리액터 링 & 영화 광고 HUD 오버레이
  push();
  const cx = width * 0.5;
  const cy = height * 0.48;
  noFill();
  stroke(56, 189, 248, 85);
  strokeWeight(2);
  ellipse(cx, cy, 460, 460);

  push();
  translate(cx, cy);
  rotate(frameCount * 0.008);
  stroke(56, 189, 248, 130);
  strokeWeight(4);
  arc(0, 0, 520, 520, 0, PI * 0.65);
  arc(0, 0, 520, 520, PI, PI * 1.65);
  rotate(-frameCount * 0.018);
  stroke(251, 191, 36, 110);
  strokeWeight(3);
  arc(0, 0, 390, 390, 0.3, PI * 0.9);
  arc(0, 0, 390, 390, PI + 0.3, TWO_PI - 0.2);
  pop();

  // 상단 영화 포스터 타이포그래피 배너
  noStroke();
  fill(251, 191, 36, 220);
  textAlign(LEFT, TOP);
  textSize(14);
  text('STARK INDUSTRIES // MARK LXXXV', 28, 22);

  fill(56, 189, 248, 210);
  textAlign(RIGHT, TOP);
  text('J.A.R.V.I.S. HUD · LIVE AR', width - 28, 22);

  // 코너 타깃 브래킷
  stroke(56, 189, 248, 160);
  strokeWeight(3);
  const b = 26;
  line(18, 18, 18 + b, 18); line(18, 18, 18, 18 + b);
  line(width - 18, 18, width - 18 - b, 18); line(width - 18, 18, width - 18, 18 + b);
  line(18, height - 18, 18 + b, height - 18); line(18, height - 18, 18, height - 18 - b);
  line(width - 18, height - 18, width - 18 - b, height - 18); line(width - 18, height - 18, width - 18, height - 18 - b);
  pop();
}

function mydrawCaptureCameraEffect() {
  // 1) 아이언맨 영화 광고 배경 + 홀로그램 HUD 먼저 그리기
  drawIronManAdBackdrop();

  // 2) 카메라 인물만 앞쪽에 합성 (배경 제거 활성 + 준비 완료 시 segCanvas 사용)
  push();
  translate(width, 0);
  scale(-1, 1);
  if (cutoutEnabled && segReady && segCanvas) {
    drawingContext.drawImage(segCanvas, 0, 0, width, height);
  } else {
    imageMode(CENTER);
    image(video, width * 0.5, height * 0.5, width, height);
  }
  pop();
}

function draw() {
  background(0);
  if (frameCount < 180) {
    push();
    fill('white');
    textSize(45);
    textAlign(CENTER, CENTER);
    text('모델을 불러오고 있습니다.', width / 2, height / 2);
    pop();
    return;
  }

  mydrawCaptureCameraEffect();
  var hand = drawHands();
  if (hand) {
    var hands = hand[0];
  }
  if (hand && stats == false) {
    var r_hands = hand[1];
    var l_hands = hand[2];
    if (l_hands.every((h) => dist(width / 2 - 150, height / 2, h.x, h.y) < 150) && r_hands.every((h) => dist(width / 2 + 150, height / 2, h.x, h.y) < 150)) {
      console.log('start!!');
      if (!startSound.isPlaying()) {
        // 사운드가 이미 재생 중이 아니라면
        startSound.play(); // 시작 효과음 재생
      }

      stats = true;
    }
  }

  if (!stats) {
    imageMode(CENTER);
    const lx = width / 2 - 150;
    const rx = width / 2 + 150;
    const ay = height / 2;
    image(handImageLeft, lx, ay, 100, 100);
    image(handImageRight, rx, ay, 100, 100);

    // 각 아크 아래 깜박이는 작은 위쪽 화살표 애니메이션
    const pulse = (sin(frameCount * 0.14) + 1) * 0.5; // 0 ~ 1
    const arrowAlpha = 60 + pulse * 195;
    const bob = sin(frameCount * 0.14) * 6;
    push();
    noStroke();
    fill(56, 189, 248, arrowAlpha);
    const drawUpArrow = (cx, cy) => {
      triangle(cx, cy - 12, cx - 12, cy + 6, cx + 12, cy + 6);
      rectMode(CENTER);
      rect(cx, cy + 12, 8, 12, 2);
    };
    drawUpArrow(lx, ay + 84 + bob);
    drawUpArrow(rx, ay + 84 + bob);
    pop();

    push();
    fill(224, 242, 254, 180 + pulse * 75);
    textSize(36);
    textStyle(BOLD);
    textAlign(CENTER, CENTER);
    text('PLACE BOTH HANDS INSIDE THE ARCS', width / 2, height - 96);
    pop();
  } else if (stats) {
    if (hands && hands[0]) {
      // console.log(hands);
      image(handImageLeft, hands[0].x, hands[0].y, 100, 100);
    }
    if (hands && hands[1]) {
      // console.log(hands);
      image(handImageRight, hands[1].x, hands[1].y, 100, 100);
    }
  }

  if (stats && counter > 0) {
    //push();
    counter -= 1 / 60;
    fill('white');
    textSize(70);
    textAlign(CENTER);
    text(round(counter), width / 2, height / 2);
    return;
  }

  if (counter <= 0 && stats) {
    if (!timerStarted) {
      // [수정] 타이머가 시작되는 첫 프레임에만 시간 기록
      timerStarted = true;
      startTime = millis();
    }
  }

  if (timerStarted && timer > 0) {
    const elapsedTime = floor((millis() - startTime) / 1000);
    timer = max(0, TIME_LIMIT - elapsedTime);

    document.getElementById('timer').innerHTML = 'Time: ' + timer;
  }

  if (stats && counter <= 0) {
    for (let i = ball.length - 1; i >= 0; i--) {
      ball[i].show();
      hands?.forEach((h) => {
        if (h && ball[i]) {
          if (ball[i].hit(h) || ball[i].l >= 120) {
            if (ball[i].t === 'O') {
              successSound.play(); // O 볼을 제거할 때 성공 소리 재생
            } else {
              failureSound.play(); // X 볼을 제거할 때 실패 소리 재생
            }

            total_score += ball[i].score;
            updateScore(total_score);
            console.log('점수는 ' + total_score);
            var new_text = ball[i].t;
            ball.splice(i, 1);
            let pos = get_pos(ball);
            ball.push(new Ball(pos[0], pos[1], new_text));
          }
        }
      });
    }
  }

  if (timer <= 0) {
    startSound.stop();
    successSound.stop();
    failureSound.stop();

    let currentScore = total_score;
    let scores = JSON.parse(localStorage.getItem('scores')) || [];
    scores.sort((a, b) => b - a);
    console.log(scores);
    if (currentScore > scores[0] || scores.length === 0) {
      console.log(currentScore, score[0]);
      captureImage();
    }
    saveScore(currentScore);
    console.log(`Current Score: ${currentScore}`);
    // background(0);
    console.log('Time Over');
    displayGameOver(currentScore);
    noLoop();
    endGame();
  }
}

function captureImage() {
  let canvas = document.querySelector('canvas');
  let dataUrl = canvas.toDataURL('image/jpeg', 0.5);
  localStorage.setItem('savedGameImage', dataUrl);
}

function loadCaptureImage() {
  let savedImage = localStorage.getItem('savedGameImage');
  if (savedImage) {
    document.getElementById('game-capture').src = savedImage; // 이미지 표시
  }
}

function endGame() {
  setTimeout(() => {
    counter = 3;
    timer = TIME_LIMIT;
    total_score = 0;
    stats = false;
    timerStarted = false;
    updateScore(total_score);
    displayRanking();
    loadCaptureImage();

    getAudioContext().state !== 'running' && getAudioContext().resume();

    loop();
  }, 5000);
}

function displayRanking() {
  let scores = JSON.parse(localStorage.getItem('scores')) || [];
  scores.sort((a, b) => b - a);
  let rankingDiv = document.getElementById('ranking');
  rankingDiv.innerHTML = '<h3>Top Scores</h3>';
  for (let i = 0; i < Math.min(5, scores.length); i++) {
    rankingDiv.innerHTML += `<p>${i + 1}등: ${scores[i]}점</p>`;
  }
}

document.addEventListener('DOMContentLoaded', displayRanking);
document.addEventListener('DOMContentLoaded', loadCaptureImage);

function displayGameOver(score) {
  fill(255);
  textSize(48);
  textAlign(CENTER);
  textStyle(BOLD);
  text('Game Over', width / 2, height / 2);
  text('당신의 점수는 ' + score + '점 입니다.', width / 2, height / 2 + 60);
}

function updateScore(newScore) {
  document.getElementById('score').innerHTML = 'Score: ' + newScore;
}

function saveScore(score) {
  let scores = JSON.parse(localStorage.getItem('scores')) || [];
  scores.push(score);
  localStorage.setItem('scores', JSON.stringify(scores));
}

function drawHands() {
  fill(0);
  noStroke();

  if (handsfree.data.hands) {
    if (handsfree.data.hands.multiHandLandmarks) {
      var landmarks = handsfree.data.hands.multiHandLandmarks;
      var nHands = landmarks.length;

      var arr = [];
      var arr_r = [];
      var arr_l = [];
      for (var h = 0; h < nHands; h++) {
        for (var i = 0; i <= 21; i++) {
          var px = landmarks[h][i].x;
          var py = landmarks[h][i].y;
          px = map(px, 0, 1, width, 0);
          py = map(py, 0, 1, 0, height);
          if (h == 0) arr_r.push({ x: px, y: py });
          if (h == 1) arr_l.push({ x: px, y: py });
          if (i == 21) arr.push({ x: px, y: py });
          fill('white');
          circle(px, py, 10);
        }
      }
      // console.log(arr);
      return [arr, arr_r, arr_l];
    }
  }
}

function get_pos(ball) {
  let x = random(50, width - 50);
  let y = random(50, height - 50);

  while (ball.some((b) => dist(x, y, b.x, b.y) < 140)) {
    x = random(50, width - 50);
    y = random(50, height - 50);
  }

  return [x, y];
}

class Ball {
  constructor(_x, _y, _t) {
    this.x = _x;
    this.y = _y;
    this.r = 100;
    this.l = 0;
    this.t = _t;
    this.score = this.t == 'O' ? 10 : -10;
  }

  show() {
    fill(random(255), random(255), random(255), 150);
    arc(this.x, this.y, this.r, this.r, PI + PI / 2, PI + PI / 2 - (PI / 60) * this.l, PIE);
    //  j를 l로 변경
    fill('white');
    circle(this.x, this.y, this.r - 30);

    if (this.t == 'X') {
      fill('red');
      textSize(50);
      text('X', this.x, this.y + 18);
    }

    if (frameCount % 6 == 0) this.l++;
  }

  hit(a) {
    if (!a) return false;

    d = dist(this.x, this.y, a.x, a.y);

    return d < 55;

    //   if (d < 55) {
    //     return true;
    //   }
    //   return false;
    // }
  }
}
