import { renderDemo } from '../audio/demo.ts';

self.onmessage = (e: MessageEvent<number>) => {
  const sampleRate = e.data;
  const { left, right } = renderDemo(sampleRate);
  self.postMessage({ left, right, sampleRate }, { transfer: [left.buffer, right.buffer] });
};
