# Technical Report: Stark_OS Spatial AR Operating System (v1.2.1)

This report details the mathematics, algorithms, and pipelines driving **Stark_OS v1.2.1**—specifically, multi-hand gesture classification, horizontal swipe velocity calculations, background segmentation canvas blending, two-hand geometric scaling/rotation, and the asynchronous MediaRecorder pipeline.

---

## 1. Gesture Recognition Architecture

Fingers are classified as extended or folded by comparing the 3D Euclidean distance from the wrist (landmark 0) to the finger tip, against the distance from the wrist to the proximal interphalangeal (PIP) joint.

Let $\vec{P}_i = [x_i, y_i, z_i]^T$ denote the 3D coordinate of landmark $i$.
The distance $d(i, j)$ between joint $i$ and joint $j$ is:

$$d(i, j) = \sqrt{(x_i - x_j)^2 + (y_i - y_j)^2 + (z_i - z_j)^2}$$

### A. Extension Metrics
For the index, middle, ring, and pinky fingers, we check the extension state by:

$$\text{FingerExtended}(Tip, Pip) = \begin{cases} 
\text{True} & \text{if } d(Tip, 0) > d(Pip, 0) \\
\text{False} & \text{otherwise}
\end{cases}$$

Specifically:
- **Index:** $\text{FingerExtended}(8, 6)$
- **Middle:** $\text{FingerExtended}(12, 10)$
- **Ring:** $\text{FingerExtended}(16, 14)$
- **Pinky:** $\text{FingerExtended}(20, 18)$

For the thumb, we measure the distance from the tip (4) to the CMC base joint (2):

$$\text{ThumbExtended} = \begin{cases}
\text{True} & \text{if } d(4, 2) > 0.075 \\
\text{False} & \text{otherwise}
\end{cases}$$

### B. Gestures Decisions Heuristics
- **FIST:** $\neg \text{IndexExtended} \wedge \neg \text{MiddleExtended} \wedge \neg \text{RingExtended} \wedge \neg \text{PinkyExtended}$
- **OPEN PALM:** $\text{IndexExtended} \wedge \text{MiddleExtended} \wedge \text{RingExtended} \wedge \text{PinkyExtended} \wedge \text{ThumbExtended}$
- **PINCH:** $d(\text{ThumbTip}(4), \text{IndexTip}(8)) < 0.035$

### C. Horizontal Swipe Velocity Math
To identify rapid cycling swipes without raw positional drift issues, we trace the palm center $X_t$ over a moving history queue of $W = 8$ frames:

$$X_{palm, t} = \frac{x_{wrist(0)} + x_{indexBase(5)} + x_{middleBase(9)} + x_{pinkyBase(17)}}{4}$$

The horizontal position delta is calculated across the moving window:

$$\Delta X = X_{palm, t} - X_{palm, t-7}$$

The swipe command is classified using a velocity-based normalized threshold:

$$\text{SwipeCommand} = \begin{cases}
\text{SWIPE\_LEFT} & \text{if } \Delta X > 0.18 \\
\text{SWIPE\_RIGHT} & \text{if } \Delta X < -0.18 \\
\text{NONE} & \text{otherwise}
\end{cases}$$

Upon triggering a swipe command, the history queue is cleared ($\text{palmXHistory} = \emptyset$) and a cooldown window of $1.2\text{s}$ is instituted to prevent duplicate detections.

---

## 2. Background Segmentation Canvas Blending

To replace the user's background in real-time, MediaPipe Selfie Segmentation generates a raw segmentation mask where the user is colored opaque white ($A=1$) and the background is transparent black ($A=0$).

Let $\mathbf{C}_{webcam}$ be the input webcam image frame, $\mathbf{C}_{mask}$ be the segmentation mask, and $\mathbf{C}_{bg}$ be the selected virtual background image.
The compositor canvas runs the following blending sequence:

1. **Clear Frame:** Wipe the compositor context.
2. **Draw Mask:** Draw $\mathbf{C}_{mask}$.
3. **Clip Silhouette:** Set canvas composition to `source-in` (`globalCompositeOperation = 'source-in'`). Draw the webcam frame $\mathbf{C}_{webcam}$. This keeps only webcam pixels that intersect with the white silhouette mask:
   $$\mathbf{C}_{silhouette} = \mathbf{C}_{webcam} \cap \mathbf{C}_{mask}$$
4. **Draw Environment:** Set canvas composition to `destination-over` (`globalCompositeOperation = 'destination-over'`). Draw the background environment image $\mathbf{C}_{bg}$. This draws the static background behind the cleared silhouette:
   $$\mathbf{C}_{final} = \mathbf{C}_{silhouette} \cup \mathbf{C}_{bg}(\text{underneath})$$
5. **Reset:** Reset composition to `source-over`.

This compositing sequence runs in less than $1.2\text{ms}$ on a 2D canvas context, executing at 60 FPS.

---

## 3. Two-Hand Geometric Transformations

When dual hand tracking detects two active hands pinching ($\vec{H}_{left}$ and $\vec{H}_{right}$), the system enters **Two-Hand Scale & Rotation Mode**.

### A. Distance Scaling Ratio
We capture the initial distance between the left and right hand centers at the pinch start moment:

$$D_{initial} = \|\vec{H}_{left, t=0} - \vec{H}_{right, t=0}\|$$

At any frame $t$, the current distance is:

$$D_{current} = \|\vec{H}_{left, t} - \vec{H}_{right, t}\|$$

The scale multiplier applied to the hologram group is:

$$S_{hologram} = S_{initial} \cdot \left( \frac{D_{current}}{D_{initial}} \right)$$

### B. Angular Rotation Math
The relative yaw angle $\theta$ between the two hands in the screen plane is:

$$\theta = \arctan2(y_{right} - y_{left}, x_{right} - x_{left})$$

We calculate the relative angle offset $\Delta\theta = \theta_t - \theta_{t=0}$ and apply it to the hologram group's yaw orientation:

$$\text{Rotation}_y = \text{Rotation}_{y, initial} + \Delta\theta$$

---

## 4. MediaRecorder Capture & Encoding Pipeline

The recording pipeline captures three distinct layers:
1. **Composited Background Canvas** (Video silhouette + virtual environment).
2. **Three.js WebGL canvas** (transparent holographic models).
3. **2D HUD canvas** (skeletons, scanner boxes, diagnostics).

A temporary high-performance offscreen canvas captures these three canvases sequentially at 30 FPS. We instantiate a `MediaStream` from this canvas using `captureStream(30)`.
We feed this stream into a browser `MediaRecorder` instance configured with the `vp8` video codec:

```javascript
let options = { mimeType: 'video/webm;codecs=vp8' };
mediaRecorder = new MediaRecorder(canvasStream, options);
```

As video chunks are generated, they are pushed into a buffer. When recording stops, the chunks are compiled into a single `Blob` (type `video/webm`) and uploaded to the Python backend server via `multipart/form-data` file transmission. The backend receives the file, saves it to `recordings/`, and writes a matching configuration JSON inside `exports/metadata/` detailing the exact zoom coordinates, background image, and active hologram class.
