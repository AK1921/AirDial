// Consent-based local-only call recording using MediaRecorder API.
// Recordings are stored locally (browser download / IndexedDB) and never uploaded to paid cloud storage.

export class LocalCallRecorder {
  private recorder: MediaRecorder | null = null;
  private mixAudioCtx: AudioContext | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private mimeType = 'audio/webm';

  isSupported(): boolean {
    return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
  }

  private buildMixedStream(stream: MediaStream): MediaStream {
    const audioTracks = stream.getAudioTracks();
    const videoTracks = stream.getVideoTracks();
    if (audioTracks.length <= 1 || typeof AudioContext === 'undefined') {
      return stream;
    }

    try {
      const ctx = new AudioContext();
      this.mixAudioCtx = ctx;
      const dest = ctx.createMediaStreamDestination();
      for (const track of audioTracks) {
        const src = ctx.createMediaStreamSource(new MediaStream([track]));
        src.connect(dest);
      }
      const mixed = new MediaStream([...dest.stream.getAudioTracks(), ...videoTracks]);
      return mixed;
    } catch {
      return stream;
    }
  }

  start(stream: MediaStream, mediaType: 'audio' | 'video'): void {
    if (!this.isSupported()) {
      throw new Error('MediaRecorder is not supported in this browser');
    }
    this.chunks = [];
    this.startedAt = Date.now();
    const recordStream = this.buildMixedStream(stream);

    const preferred =
      mediaType === 'video'
        ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];

    this.mimeType = preferred.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    this.recorder = this.mimeType
      ? new MediaRecorder(recordStream, { mimeType: this.mimeType })
      : new MediaRecorder(recordStream);

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    this.recorder.start(1000);
  }

  async stop(): Promise<{
    blob: Blob;
    durationSeconds: number;
    fileSizeBytes: number;
    mimeType: string;
  }> {
    if (!this.recorder) {
      throw new Error('Recorder is not active');
    }

    const recorder = this.recorder;
    const durationSeconds = Math.max(1, Math.floor((Date.now() - this.startedAt) / 1000));

    await new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      if (recorder.state !== 'inactive') {
        recorder.stop();
      } else {
        resolve();
      }
    });

    const type = recorder.mimeType || this.mimeType || 'audio/webm';
    const blob = new Blob(this.chunks, { type });
    this.recorder = null;
    this.chunks = [];
    if (this.mixAudioCtx) {
      this.mixAudioCtx.close().catch(() => undefined);
      this.mixAudioCtx = null;
    }

    return {
      blob,
      durationSeconds,
      fileSizeBytes: blob.size,
      mimeType: type,
    };
  }
}

