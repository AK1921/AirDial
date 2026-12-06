/**
 * Isolated Push-to-Talk Voice Note recorder using MediaRecorder.
 * Returns a base64 dataUrl (under 2.5 MB) ready to send as an audio attachment.
 */
export class VoiceNoteRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: BlobPart[] = [];
  private startedAt = 0;

  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof MediaRecorder !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia)
    );
  }

  async start(): Promise<void> {
    if (!this.isSupported()) {
      throw new Error('Voice notes are not supported in this browser');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';

    this.chunks = [];
    this.startedAt = Date.now();
    this.recorder = new MediaRecorder(this.stream, { mimeType });
    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.recorder.start(200);
  }

  async stop(): Promise<{
    dataUrl: string;
    durationSeconds: number;
    mimeType: string;
    sizeBytes: number;
  }> {
    if (!this.recorder) {
      throw new Error('No active voice note recording');
    }
    const rec = this.recorder;
    const mimeType = rec.mimeType || 'audio/webm';
    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(this.chunks, { type: mimeType }));
      rec.stop();
    });
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;

    if (blob.size > 2.5 * 1024 * 1024) {
      throw new Error('Voice note exceeds 2.5 MB limit');
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to encode voice note'));
      reader.readAsDataURL(blob);
    });

    return {
      dataUrl,
      durationSeconds: Math.max(1, Math.round((Date.now() - this.startedAt) / 1000)),
      mimeType,
      sizeBytes: blob.size,
    };
  }

  cancel() {
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {
      // Ignore
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
  }
}

