/** Two soft tones, made here so that no sound file is needed. Without a press before, a browser may stay silent. */
export function ring(isMine: boolean): () => void {
  const context = new AudioContext();
  const play = () => {
    for (const [at, pitch] of isMine
      ? [[0, 420]]
      : [
          [0, 660],
          [0.28, 880],
        ]) {
      const tone = context.createOscillator();
      const loud = context.createGain();
      const from = context.currentTime + at;
      tone.frequency.value = pitch;
      loud.gain.setValueAtTime(0, from);
      loud.gain.linearRampToValueAtTime(isMine ? 0.04 : 0.14, from + 0.03);
      loud.gain.exponentialRampToValueAtTime(0.0001, from + 0.6);
      tone.connect(loud).connect(context.destination);
      tone.start(from);
      tone.stop(from + 0.7);
    }
    if (!isMine && navigator.userActivation?.hasBeenActive) navigator.vibrate?.([180, 100, 180]);
  };
  play();
  const timer = setInterval(play, isMine ? 3000 : 2000);
  return () => {
    clearInterval(timer);
    void context.close();
  };
}
