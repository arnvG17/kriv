const reviewMime = 'video/mp4;codecs=avc1.42001f,mp4a.40.2';
const maxReviewBytes = 200 * 1024 ** 2;

export async function createReviewExport(file: File, progress: (percent: number) => void) {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(reviewMime)) {
    throw new Error('Open Kriv in a browser that supports H.264 MP4 recording, such as current Chrome or Edge.');
  }
  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  const image = canvas.getContext('2d', { alpha: false });
  if (!image || typeof canvas.captureStream !== 'function' || typeof video.requestVideoFrameCallback !== 'function') {
    throw new Error('This browser could not prepare the watermarked review.');
  }
  const url = URL.createObjectURL(file);
  const audio = new AudioContext();
  let recorder: MediaRecorder | undefined;
  let stream: MediaStream | undefined;
  let nextFrame = 0;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const resume = audio.resume();
    const ready = new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error('Choose a playable H.264 MP4 for the clean final.')), { once: true });
    });
    video.src = url;
    await Promise.race([Promise.all([ready, resume]), new Promise<void>((_, reject) => {
      const timeout = AbortSignal.timeout(20000);
      timeout.addEventListener('abort', () => reject(new Error('The video could not be opened for review.')), { once: true });
    })]);
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
      throw new Error('Choose an MP4 with a playable video track.');
    }
    const portrait = video.videoHeight > video.videoWidth;
    const scale = Math.min(1, (portrait ? 480 : 854) / video.videoWidth, (portrait ? 854 : 480) / video.videoHeight);
    canvas.width = Math.max(2, Math.floor(video.videoWidth * scale / 2) * 2);
    canvas.height = Math.max(2, Math.floor(video.videoHeight * scale / 2) * 2);
    const paint = () => {
      image.drawImage(video, 0, 0, canvas.width, canvas.height);
      const fontSize = Math.max(9, Math.round(Math.min(canvas.width, canvas.height) * 0.056));
      image.font = `bold ${fontSize}px sans-serif`;
      image.textAlign = 'center';
      image.textBaseline = 'middle';
      const label = 'KRIV · REVIEW COPY';
      const width = image.measureText(label).width + fontSize * 1.4;
      image.fillStyle = 'rgba(0,0,0,0.68)';
      image.fillRect((canvas.width - width) / 2, canvas.height * 0.75 - fontSize, width, fontSize * 2);
      image.fillStyle = '#fff';
      image.fillText(label, canvas.width / 2, canvas.height * 0.75, canvas.width * 0.94);
    };
    paint();
    stream = canvas.captureStream(0);
    const frameTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    const audioOutput = audio.createMediaStreamDestination();
    audio.createMediaElementSource(video).connect(audioOutput);
    for (const track of audioOutput.stream.getAudioTracks()) stream.addTrack(track);
    recorder = new MediaRecorder(stream, { mimeType: reviewMime, videoBitsPerSecond: 900000, audioBitsPerSecond: 96000 });
    const activeRecorder = recorder;
    const chunks: Blob[] = [];
    let total = 0;
    let lastFrame = -1;
    let error: Error | undefined;
    const capture = (_: number, frame: VideoFrameCallbackMetadata) => {
      if (frame.mediaTime - lastFrame >= 1 / 25) {
        paint();
        frameTrack.requestFrame();
        progress(Math.min(99, Math.floor(frame.mediaTime * 100 / video.duration)));
        lastFrame = frame.mediaTime;
      }
      nextFrame = video.requestVideoFrameCallback(capture);
    };
    const handlers = new AbortController();
    try {
      await new Promise<void>((resolve, reject) => {
        const options = { signal: handlers.signal };
        function stopWithError(message: string) {
          error = new Error(message);
          if (activeRecorder.state !== 'inactive') activeRecorder.stop();
          else reject(error);
        }
        activeRecorder.addEventListener('dataavailable', event => {
          if (!event.data.size) return;
          total += event.data.size;
          if (total > maxReviewBytes) stopWithError('The generated review exceeds 200 MB. Use a shorter final export.');
          else chunks.push(event.data);
        }, options);
        activeRecorder.addEventListener('error', () => reject(new Error('The browser could not encode the review MP4.')), options);
        activeRecorder.addEventListener('stop', () => error ? reject(error) : resolve(), options);
        video.addEventListener('ended', () => {
          if (activeRecorder.state !== 'inactive') activeRecorder.stop();
        }, options);
        video.addEventListener('error', () => stopWithError('The source video stopped decoding.'), options);
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) stopWithError('Keep this tab visible while Kriv prepares the review.');
        }, options);
        activeRecorder.start(1000);
        frameTrack.requestFrame();
        nextFrame = video.requestVideoFrameCallback(capture);
        void video.play().catch(() => stopWithError('The browser could not play the final for conversion.'));
      });
    } finally { handlers.abort(); }
    if (!chunks.length) throw new Error('The browser produced an empty review file.');
    return new File(chunks, `${file.name.replace(/\.mp4$/i, '')}-review.mp4`, { type: 'video/mp4' });
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    if (nextFrame) video.cancelVideoFrameCallback(nextFrame);
    video.pause();
    stream?.getTracks().forEach(track => track.stop());
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    await audio.close();
  }
}
