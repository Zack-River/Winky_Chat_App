import type { Attached } from '../engine/types.ts';

const longest = 2048;

const drawn = (source: CanvasImageSource, width: number, height: number) => {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.getContext('2d')!.drawImage(source, 0, 0, width, height);
  return canvas;
};
const blobOf = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** Pictures are drawn again: smaller, and without the place and camera that a phone writes into them. */
export async function prepare(file: File): Promise<Attached> {
  const plain: Attached = {
    blob: file,
    name: file.name || 'file',
    type: file.type || 'application/octet-stream',
    kind: 'file',
  };
  if (/^image\/(jpeg|png|webp|heic|avif)$/.test(file.type)) {
    const picture = await createImageBitmap(file).catch(() => undefined);
    if (!picture) return plain;
    const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
    const [width, height] = [picture.width, picture.height].map((side) => Math.max(1, Math.round(side * scale)));
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await blobOf(drawn(picture, width, height), type, 0.86);
    const tiny = 16 / Math.max(width, height);
    const preview = drawn(
      picture,
      Math.max(1, Math.round(width * tiny)),
      Math.max(1, Math.round(height * tiny)),
    ).toDataURL('image/jpeg', 0.5);
    picture.close();
    return blob ? { ...plain, blob, type, kind: 'image', width, height, preview } : plain;
  }
  if (/^video\/(mp4|webm|quicktime)$/.test(file.type)) {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const isKnown = await new Promise<boolean>((resolve) => {
      video.onloadedmetadata = () => resolve(true);
      video.onerror = () => resolve(false);
      video.src = url;
    });
    URL.revokeObjectURL(url);
    if (isKnown && video.videoWidth)
      return {
        ...plain,
        kind: 'video',
        width: video.videoWidth,
        height: video.videoHeight,
        seconds: Math.round(video.duration),
      };
  }
  return plain;
}

/** A square photo of a person or group. */
export async function square(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const cut = await createImageBitmap(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side);
  return (await blobOf(drawn(cut, 320, 320), 'image/jpeg', 0.85))!;
}

export interface Recorder {
  seconds: () => number;
  stop: () => Promise<Attached>;
}

export async function startRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((one) => MediaRecorder.isTypeSupported(one));
  const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = ({ data }) => parts.push(data);
  const audio = new AudioContext();
  const hearing = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(hearing);
  const wave = new Uint8Array(hearing.fftSize);
  const loud: number[] = [];
  const timer = setInterval(() => {
    hearing.getByteTimeDomainData(wave);
    loud.push(Math.max(...wave.map((one) => Math.abs(one - 128))));
  }, 80);
  const start = performance.now();
  recorder.start();
  return {
    seconds: () => (performance.now() - start) / 1000,
    async stop() {
      clearInterval(timer);
      const seconds = Math.round((performance.now() - start) / 1000);
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        recorder.stop();
      });
      stream.getTracks().forEach((track) => track.stop());
      await audio.close();
      const bars = Math.min(32, loud.length);
      const top = Math.max(8, ...loud);
      const peaks = Array.from({ length: bars }, (_, n) => {
        const slice = loud.slice(
          Math.floor((n * loud.length) / bars),
          Math.floor(((n + 1) * loud.length) / bars) || undefined,
        );
        return Math.round((Math.max(0, ...slice) / top) * 31);
      });
      const plain = (type ?? 'audio/webm').split(';')[0];
      return { blob: new Blob(parts, { type: plain }), name: 'voice', type: plain, kind: 'voice', seconds, peaks };
    },
  };
}
