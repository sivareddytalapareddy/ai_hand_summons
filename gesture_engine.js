// ==========================================
// STARK_OS v2.0 - PLANET MANIPULATION GESTURE ENGINE
// 5 Core Gestures + Rebuild Gesture
// ==========================================

const StarkOSGestureEngine = {
  // Separate swipe history per hand instance
  historyLeft: [],
  historyRight: [],
  lastSwipeTime: { left: 0, right: 0 },
  SWIPE_COOLDOWN: 800,

  // ---- Distance Helpers ----
  getDistance(pt1, pt2) {
    const dx = pt1.x - pt2.x;
    const dy = pt1.y - pt2.y;
    return Math.sqrt(dx * dx + dy * dy);
  },

  get3DDistance(pt1, pt2) {
    const dx = pt1.x - pt2.x;
    const dy = pt1.y - pt2.y;
    const dz = (pt1.z || 0) - (pt2.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  },

  // ---- Palm Width (normalizer) ----
  getPalmWidth(landmarks) {
    return this.getDistance(landmarks[5], landmarks[17]);
  },

  // ---- Finger Extended Check (relative to knuckle, not wrist) ----
  isFingerExtended(landmarks, tipIdx, mcpIdx) {
    const wrist = landmarks[0];
    const tip = landmarks[tipIdx];
    const mcp = landmarks[mcpIdx];
    return this.getDistance(tip, wrist) > this.getDistance(mcp, wrist) * 1.1;
  },

  // ---- Thumb Extended Check ----
  isThumbExtended(landmarks) {
    return this.getDistance(landmarks[4], landmarks[2]) > 0.06;
  },

  // ---- Primary Classify Per Hand ----
  classifyHand(landmarks, handSide) {
    if (!landmarks || landmarks.length < 21) return 'UNKNOWN';

    const palmWidth = this.getPalmWidth(landmarks);
    const wrist = landmarks[0];
    const rawCenterX = (wrist.x + landmarks[5].x + landmarks[9].x + landmarks[17].x) / 4.0;
    const now = performance.now();

    // Track per-hand history for swipes
    const history = handSide === 'left' ? this.historyLeft : this.historyRight;
    history.push({ x: rawCenterX, t: now });
    if (history.length > 10) history.shift();

    // -- SWIPE detection: fast lateral motion over 200ms window --
    if (history.length >= 5) {
      const lastSwipe = this.lastSwipeTime[handSide] || 0;
      if (now - lastSwipe > this.SWIPE_COOLDOWN) {
        const recent = history.slice(-5);
        const deltaX = recent[recent.length - 1].x - recent[0].x;
        const deltaT = recent[recent.length - 1].t - recent[0].t;

        if (deltaT < 300 && Math.abs(deltaX) > 0.14) {
          this.lastSwipeTime[handSide] = now;
          if (handSide === 'left') this.historyLeft = [];
          else this.historyRight = [];

          // Mirrored: raw leftward motion = user swiped right
          return deltaX > 0 ? 'SWIPE_LEFT' : 'SWIPE_RIGHT';
        }
      }
    }

    // ---- Finger states ----
    const indexExt  = this.isFingerExtended(landmarks, 8, 5);
    const middleExt = this.isFingerExtended(landmarks, 12, 9);
    const ringExt   = this.isFingerExtended(landmarks, 16, 13);
    const pinkyExt  = this.isFingerExtended(landmarks, 20, 17);
    const thumbExt  = this.isThumbExtended(landmarks);

    // Pinch: thumb tip vs index tip, normalized by palm width
    const pinchDist = this.get3DDistance(landmarks[4], landmarks[8]);
    const normalizedPinch = palmWidth > 0 ? pinchDist / palmWidth : pinchDist;
    const isPinching = normalizedPinch < 0.35;

    // ---- PINCH ----
    if (isPinching) return 'PINCH';

    // ---- FIST: all 4 fingers folded ----
    if (!indexExt && !middleExt && !ringExt && !pinkyExt) {
      if (thumbExt) {
        const thumbTipY = landmarks[4].y;
        const thumbBaseY = landmarks[2].y;
        if (thumbTipY < thumbBaseY - 0.04) return 'THUMBS_UP';
        if (thumbTipY > thumbBaseY + 0.04) return 'THUMBS_DOWN';
      }
      return 'FIST';
    }

    // ---- OPEN PALM: all 4 fingers extended ----
    if (indexExt && middleExt && ringExt && pinkyExt) return 'OPEN_PALM';

    // ---- INDEX POINT: only index extended ----
    if (indexExt && !middleExt && !ringExt && !pinkyExt) return 'INDEX_POINT';

    // ---- PEACE SIGN ----
    if (indexExt && middleExt && !ringExt && !pinkyExt) return 'PEACE_SIGN';

    return 'UNKNOWN';
  },

  // ---- Dual-hand gesture checks ----
  isDualFist(handsData) {
    return handsData.left.detected && handsData.right.detected &&
           handsData.left.gesture === 'FIST' && handsData.right.gesture === 'FIST';
  },

  isDualOpenPalm(handsData) {
    return handsData.left.detected && handsData.right.detected &&
           handsData.left.gesture === 'OPEN_PALM' && handsData.right.gesture === 'OPEN_PALM';
  },

  isDualPinch(handsData) {
    return handsData.left.detected && handsData.right.detected &&
           handsData.left.gesture === 'PINCH' && handsData.right.gesture === 'PINCH';
  }
};
