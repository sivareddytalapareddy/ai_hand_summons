// ==========================================
// STARK_OS v12.1 - GESTURE RECOGNITION ENGINE
// ==========================================

const StarkOSGestureEngine = {
  // Moving history buffer for horizontal swipe detection
  palmXHistory: [],

  // Helper to calculate Euclidean distance between two 3D landmarks
  getDistance: function(pt1, pt2) {
    return Math.sqrt(
      Math.pow(pt1.x - pt2.x, 2) +
      Math.pow(pt1.y - pt2.y, 2) +
      Math.pow(pt1.z - pt2.z, 2)
    );
  },

  // Helper to check if a finger is extended relative to the wrist
  isFingerExtended: function(landmarks, tipIdx, pipIdx) {
    const wrist = landmarks[0];
    const distTip = this.getDistance(landmarks[tipIdx], wrist);
    const distPip = this.getDistance(landmarks[pipIdx], wrist);
    return distTip > distPip;
  },

  // Primary Classification Function
  classifyHand: function(landmarks) {
    if (!landmarks || landmarks.length < 21) return 'UNKNOWN';

    // Calculate raw palm center X for swipe tracking
    const wrist = landmarks[0];
    const indexBase = landmarks[5];
    const middleBase = landmarks[9];
    const pinkyBase = landmarks[17];
    const rawCenterX = (wrist.x + indexBase.x + middleBase.x + pinkyBase.x) / 4.0;

    // Track history for swipe velocity (max 8 frames)
    this.palmXHistory.push(rawCenterX);
    if (this.palmXHistory.length > 8) {
      this.palmXHistory.shift();
    }

    // Check Swipe triggers if history is full
    if (this.palmXHistory.length >= 8) {
      const deltaX = rawCenterX - this.palmXHistory[0];
      const swipeThreshold = 0.18; // Normalized coordinate delta

      if (deltaX > swipeThreshold) {
        // Hand moved raw-left, which maps to user's left (mirrored)
        this.palmXHistory = []; // Reset history to prevent duplicate triggers
        return 'SWIPE_LEFT';
      } else if (deltaX < -swipeThreshold) {
        // Hand moved raw-right, which maps to user's right (mirrored)
        this.palmXHistory = []; // Reset
        return 'SWIPE_RIGHT';
      }
    }

    // 1. Classify individual fingers
    const indexExtended = this.isFingerExtended(landmarks, 8, 6);
    const middleExtended = this.isFingerExtended(landmarks, 12, 10);
    const ringExtended = this.isFingerExtended(landmarks, 16, 14);
    const pinkyExtended = this.isFingerExtended(landmarks, 20, 18);
    
    const thumbKnuckleDist = this.getDistance(landmarks[4], landmarks[2]);
    const thumbExtended = thumbKnuckleDist > 0.075;

    // 2. Pinch Distance
    const pinchDist = this.getDistance(landmarks[4], landmarks[8]);
    const isPinching = pinchDist < 0.035;

    // 3. Pose Decisions
    
    // PINCH: Thumb and Index tips touching
    if (isPinching) {
      return 'PINCH';
    }

    // FIST: All 4 major fingers are folded
    if (!indexExtended && !middleExtended && !ringExtended && !pinkyExtended) {
      // Check Thumbs Up / Down within Fist configuration
      if (thumbExtended) {
        const thumbTipY = landmarks[4].y;
        const thumbBaseY = landmarks[2].y;
        
        if (thumbTipY < thumbBaseY - 0.03) {
          return 'THUMBS_UP';
        } else if (thumbTipY > thumbBaseY + 0.03) {
          return 'THUMBS_DOWN';
        }
      }
      return 'FIST';
    }

    // PEACE SIGN: Index and Middle extended, Ring and Pinky folded
    if (indexExtended && middleExtended && !ringExtended && !pinkyExtended) {
      return 'PEACE_SIGN';
    }

    // OPEN PALM: All major fingers extended
    if (indexExtended && middleExtended && ringExtended && pinkyExtended) {
      return 'OPEN_PALM';
    }

    return 'UNKNOWN';
  }
};
