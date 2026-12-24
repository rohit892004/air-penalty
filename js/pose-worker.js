// pose-worker.js - runs pose.js in the background, so finding the body never slows down the game.
import { Pose } from './pose.js';

let pose = null;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'open') {
      pose?.close();
      pose = null;
      pose = await Pose.create(data.files, data.delegate);
      self.postMessage({ type: 'open' });
    } else if (data.type === 'look') {
      const { bitmap } = data, t0 = performance.now();
      const body = pose.detect(bitmap, bitmap.width, bitmap.height, data.ms, data.search);
      self.postMessage({ type: 'look', body, bitmap, ms: performance.now() - t0 }, [bitmap, ...(body?.outline ? [body.outline.data.buffer] : [])]);
    }
  } catch (e) {
    data.bitmap?.close();
    self.postMessage({ type: 'error', message: String(e?.message ?? e) });
  }
};
self.postMessage({ type: 'hello' });
