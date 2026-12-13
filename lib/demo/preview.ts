/** Browser demo encoder. Production must generate/verify previews on a trusted worker. */
export function previewDimensions(width: number, height: number) {
  const scale = Math.min(1, 640 / Math.max(width, height));
  return { width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2) };
}

function paint(canvas: HTMLCanvasElement, source: CanvasImageSource, label: string) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas preview generation is unavailable.');
  const { width, height } = canvas;
  context.drawImage(source, 0, 0, width, height);
  context.save();
  context.fillStyle = 'rgba(0,0,0,.34)';
  context.fillRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate(-Math.PI / 10);
  context.textAlign = 'center';
  context.font = `bold ${Math.max(12, Math.round(width / 23))}px sans-serif`;
  context.fillStyle = 'rgba(255,255,255,.65)';
  for (let y = -height; y < height; y += Math.max(45, height / 4)) {
    context.fillText('KRIV / REVIEW ONLY', 0, y);
  }
  context.restore();
  context.fillStyle = '#dcff73';
  context.fillRect(0, height - 27, width, 27);
  context.fillStyle = '#1d1c18';
  context.font = 'bold 11px sans-serif';
  context.fillText(`KRIV • ${label.slice(0, 45)} • LOW RES`, 10, height - 10);
}

export async function generateProtectedPreview(file: File, label: string, progress: (value: string) => void, signal?: AbortSignal): Promise<File> {
  signal?.throwIfAborted();
  const image = /\.(png|jpe?g)$/i.test(file.name);
  const canvas = document.createElement('canvas');
  if (image) {
    const bitmap = await createImageBitmap(file);
    try {
      Object.assign(canvas, previewDimensions(bitmap.width, bitmap.height));
      paint(canvas, bitmap, label);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not encode the preview.')), 'image/jpeg', .5));
      signal?.throwIfAborted();
      return new File([blob], 'kriv-protected-preview.jpg', { type: 'image/jpeg' });
    } finally { bitmap.close(); }
  }
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) throw new Error('This browser cannot generate video previews. Try Chrome or use the sample exports.');
  const mime = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(value => MediaRecorder.isTypeSupported(value));
  if (!mime) throw new Error('No supported recording format. Try Chrome or use the sample exports.');
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(file);
  let audio: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let frame = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error('Media took too long to load. Try a smaller H.264 MP4.')), 15000);
      const abort = () => finish(new Error('Preview generation cancelled.'));
      const finish = (error?: Error) => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); video.onloadeddata = null; video.onerror = null; error ? reject(error) : resolve(); };
      signal?.addEventListener('abort', abort, { once: true });
      video.onloadeddata = () => finish();
      video.onerror = () => finish(new Error('Cannot decode this video. Choose H.264 MP4 or WebM.'));
      video.src = url;
    });
    signal?.throwIfAborted();
    if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 60) throw new Error('Automatic demo previews support clips up to 60 seconds. Use a shorter clip or the sample exports.');
    Object.assign(canvas, previewDimensions(video.videoWidth, video.videoHeight));
    paint(canvas, video, label);
    stream = canvas.captureStream(24);
    audio = new AudioContext();
    await audio.resume();
    if (audio.state !== 'running') throw new Error('Browser audio is paused. Click the upload control again to enable preview generation.');
    const destination = audio.createMediaStreamDestination();
    audio.createMediaElementSource(video).connect(destination);
    destination.stream.getAudioTracks().forEach(track => stream!.addTrack(track));
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 450000, audioBitsPerSecond: 64000 });
    const chunks: Blob[] = [];
    const recorded = await new Promise<Blob>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timeout); document.removeEventListener('visibilitychange', visibility); signal?.removeEventListener('abort', abort);
        error ? reject(error) : resolve(new Blob(chunks, { type: mime }));
      };
      const abort = () => finish(new Error('Preview generation cancelled.'));
      const visibility = () => { if (document.hidden) finish(new Error('Keep this tab visible while creating the video preview. Please retry.')); };
      const timeout = setTimeout(() => finish(new Error('Preview encoding timed out. Try a shorter clip.')), 90000);
      signal?.addEventListener('abort', abort, { once: true });
      document.addEventListener('visibilitychange', visibility);
      recorder!.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder!.onerror = () => finish(new Error('Preview encoding failed. Please retry with a shorter clip.'));
      recorder!.onstop = () => finish();
      video.onended = () => recorder!.stop();
      const draw = () => { paint(canvas, video, label); progress(`Burning watermark · ${Math.min(99, Math.round(video.currentTime / video.duration * 100))}% · keep this tab open`); frame = requestAnimationFrame(draw); };
      recorder!.start(250);
      void video.play().then(draw).catch(() => finish(new Error('Video playback was blocked. Click upload and retry.')));
    });
    if (!recorded.size) throw new Error('The generated preview was empty. Please retry.');
    return new File([recorded], `kriv-protected-preview.${mime.startsWith('video/mp4') ? 'mp4' : 'webm'}`, { type: mime.split(';')[0] });
  } finally {
    cancelAnimationFrame(frame);
    video.pause(); video.onended = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    if (audio) await audio.close();
    video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url);
  }
}
