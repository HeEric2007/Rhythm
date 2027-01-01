import { stretch } from './stretch.ts';

export interface StretchRequest {
  channels: Float32Array<ArrayBuffer>[];
  sampleRate: number;
  rate: number;
}

export type StretchReply = { type: 'progress'; done: number } | { type: 'done'; channels: Float32Array<ArrayBuffer>[] };

self.onmessage = ({ data }: MessageEvent<StretchRequest>) => {
  const reply = (message: StretchReply, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });
  const channels = stretch(data.channels, data.sampleRate, data.rate, (done) => reply({ type: 'progress', done }));
  reply({ type: 'done', channels }, channels.map((c) => c.buffer));
};
