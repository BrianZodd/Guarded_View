// Copies the MediaPipe WASM runtime out of node_modules and downloads the BlazeFace face detector
// and the EfficientDet-Lite0 object detector so the app serves everything from the laptop (NFR-23
// posture: nothing about the demo depends on the internet once this has run).
import { cpSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
// The package's exports map hides package.json; the main entry sits at the package root.
const pkgDir = dirname(require.resolve('@mediapipe/tasks-vision'));
const dest = 'packages/web/public/models';
mkdirSync(join(dest, 'wasm'), { recursive: true });
cpSync(join(pkgDir, 'wasm'), join(dest, 'wasm'), { recursive: true });
console.log('Copied MediaPipe wasm runtime to', join(dest, 'wasm'));

const MODELS = [
  {
    name: 'BlazeFace short-range',
    file: 'blaze_face_short_range.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
  },
  {
    name: 'EfficientDet-Lite0',
    file: 'efficientdet_lite0.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
  },
];
for (const m of MODELS) {
  const modelPath = join(dest, m.file);
  if (existsSync(modelPath)) {
    console.log('Model already present:', modelPath);
    continue;
  }
  const res = await fetch(m.url);
  if (!res.ok) throw new Error(`${m.name} download failed: ${res.status} ${res.statusText}`);
  writeFileSync(modelPath, Buffer.from(await res.arrayBuffer()));
  console.log(`Downloaded ${m.name} model to`, modelPath);
}
