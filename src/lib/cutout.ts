/**
 * Cuts the person out of a photo (for the "vintage" share picture), on the device, with Google's
 * MediaPipe selfie segmenter (~250 KB model, loaded only when needed). Nothing is uploaded.
 * Returns a canvas with a transparent background, or null when no clear person is found (the
 * picture then uses the plain photo).
 */

const VERSION = "0.10.14";
const BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}`;
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let segmenter: Promise<any | null> | null = null;
function getSegmenter() {
  if (!segmenter) {
    segmenter = (async () => {
      const vision = await import(/* @vite-ignore */ `${BASE}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
      return await vision.ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
        runningMode: "IMAGE",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
    })().catch(() => null);
  }
  return segmenter;
}

/**
 * Only the main person: the biggest connected area of the mask (plus a 2-cell margin for soft
 * edges). Drops stray bits the model mistakes for a person (a lamp, a hand-shaped shadow).
 */
function largestBlob(conf: Float32Array, w: number, h: number): Uint8Array {
  const label = new Int32Array(w * h).fill(-1);
  let best = -1;
  let bestSize = 0;
  const stack: number[] = [];
  let id = 0;
  for (let start = 0; start < w * h; start++) {
    if (label[start] !== -1 || conf[start] < 0.5) continue;
    let n = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const k = stack.pop()!;
      n++;
      const x = k % w;
      const y = (k - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nk = ny * w + nx;
        if (label[nk] === -1 && conf[nk] >= 0.5) {
          label[nk] = id;
          stack.push(nk);
        }
      }
    }
    if (n > bestSize) {
      bestSize = n;
      best = id;
    }
    id++;
  }
  const keep = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    if (label[k] !== best) continue;
    const x = k % w;
    const y = (k - x) / w;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) keep[ny * w + nx] = 1;
      }
  }
  return keep;
}

const cache = new Map<string, HTMLCanvasElement | null>();

/** the person in `img`, cut out on a transparent canvas (size × size, cover-cropped), or null */
export async function cutOutPerson(img: HTMLImageElement, key: string, size = 640): Promise<HTMLCanvasElement | null> {
  if (cache.has(key)) return cache.get(key)!;
  const seg = await getSegmenter();
  if (!seg) return null;

  // square crop, biased to the top (faces)
  const src = document.createElement("canvas");
  src.width = size;
  src.height = size;
  const s = src.getContext("2d", { willReadFrequently: true })!;
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const sw = size / scale;
  const sh = size / scale;
  s.drawImage(img, (img.naturalWidth - sw) / 2, Math.max(0, (img.naturalHeight - sh) * 0.25), sw, sh, 0, 0, size, size);

  let result: HTMLCanvasElement | null = null;
  try {
    const out = seg.segment(src);
    const mask = out.confidenceMasks?.[0];
    if (mask) {
      const conf: Float32Array = mask.getAsFloat32Array();
      const mw = mask.width;
      const mh = mask.height;
      const keep = largestBlob(conf, mw, mh);
      const pixels = s.getImageData(0, 0, size, size);
      let covered = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const m = Math.floor((y * mh) / size) * mw + Math.floor((x * mw) / size);
          const c = keep[m] ? conf[m] : 0;
          // soft edge between 0.35 and 0.7 confidence
          const a = Math.min(1, Math.max(0, (c - 0.35) / 0.35));
          pixels.data[(y * size + x) * 4 + 3] = Math.round(a * 255);
          if (a > 0.5) covered++;
        }
      }
      const share = covered / (size * size);
      // a believable person: not a speck, not the whole frame
      if (share > 0.06 && share < 0.85) {
        result = document.createElement("canvas");
        result.width = size;
        result.height = size;
        result.getContext("2d")!.putImageData(pixels, 0, 0);
      }
      mask.close?.();
    }
    out.close?.();
  } catch {
    result = null;
  }
  cache.set(key, result);
  return result;
}

// ── eyes ─────────────────────────────────────────────────────────────────────
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let faceDetector: Promise<any | null> | null = null;
function getFaceDetector() {
  if (!faceDetector) {
    faceDetector = (async () => {
      const vision = await import(/* @vite-ignore */ `${BASE}/vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
      return await vision.FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: "CPU" },
        runningMode: "IMAGE",
        minDetectionConfidence: 0.5,
      });
    })().catch(() => null);
  }
  return faceDetector;
}

export type Eyes = { left: [number, number]; right: [number, number] }; // 0–1 of the image's width / height
const eyeCache = new Map<string, Eyes | null>();

/** where the main face's eyes are in `img` (as fractions of its size), or null if no face is found */
export async function findEyes(img: HTMLImageElement, key: string): Promise<Eyes | null> {
  if (eyeCache.has(key)) return eyeCache.get(key)!;
  let eyes: Eyes | null = null;
  try {
    const det = await getFaceDetector();
    if (det) {
      const res = det.detect(img);
      // the biggest face is the artist
      const faces = [...(res?.detections || [])].sort(
        (a, b) => (b.boundingBox?.width || 0) * (b.boundingBox?.height || 0) - (a.boundingBox?.width || 0) * (a.boundingBox?.height || 0),
      );
      const kp = faces[0]?.keypoints;
      // keypoints: right eye, left eye, nose tip, mouth, right ear, left ear (normalised 0–1)
      if (kp && kp.length >= 2) eyes = { right: [kp[0].x, kp[0].y], left: [kp[1].x, kp[1].y] };
    }
  } catch {
    eyes = null;
  }
  eyeCache.set(key, eyes);
  return eyes;
}
