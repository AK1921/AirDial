export interface TranscriptSegment {
  id: string;
  speakerLabel: string;
  text: string;
  timestampMs: number;
  createdAt: string;
}

type SpeechRecognitionCtor = new () => {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isLiveSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export class LocalCallTranscriber {
  private recognition: InstanceType<SpeechRecognitionCtor> | null = null;
  private active = false;
  private paused = false;
  private startedAt = 0;

  start(
    speakerLabel: string,
    onSegment: (segment: TranscriptSegment) => void,
    onError?: (msg: string) => void
  ): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;

    this.stop();
    this.startedAt = Date.now();
    this.active = true;
    this.paused = false;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-US';

    rec.onresult = (event: any) => {
      if (this.paused) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          const text = String(res[0]?.transcript || '').trim();
          if (text) {
            onSegment({
              id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              speakerLabel,
              text,
              timestampMs: Math.max(0, Date.now() - this.startedAt),
              createdAt: new Date().toISOString(),
            });
          }
        }
      }
    };

    rec.onerror = (ev: any) => {
      if (ev?.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
        onError?.(`Speech recognition error: ${ev.error}`);
      }
    };

    rec.onend = () => {
      if (this.active && !this.paused) {
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    this.recognition = rec;
    rec.start();
    return true;
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (!this.recognition) return;
    if (paused) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore
      }
    } else if (this.active) {
      try {
        this.recognition.start();
      } catch {
        // Ignore
      }
    }
  }

  stop() {
    this.active = false;
    this.paused = false;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
  }
}

export function formatTimestampMs(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function generateLocalExtractiveSummary(segments: TranscriptSegment[]): string {
  if (segments.length === 0) return 'No transcript segments available to summarize.';
  const actionKeywords = /\b(will|need to|todo|action|follow up|send|schedule|tomorrow|deadline|agree|decided)\b/i;
  const actionLines = segments.filter((s) => actionKeywords.test(s.text));
  const keyHighlights = segments.slice(0, 3);

  const lines: string[] = ['Local Extractive Summary (0 external API calls):'];
  lines.push(`• Total segments: ${segments.length}`);
  if (keyHighlights.length > 0) {
    lines.push('• Opening / Key points:');
    keyHighlights.forEach((s) => lines.push(`  - [${formatTimestampMs(s.timestampMs)}] ${s.speakerLabel}: ${s.text}`));
  }
  if (actionLines.length > 0) {
    lines.push('• Potential Action Items:');
    actionLines.slice(0, 5).forEach((s) => lines.push(`  - [${formatTimestampMs(s.timestampMs)}] ${s.speakerLabel}: ${s.text}`));
  }
  return lines.join('\n');
}

export function exportTranscriptAsTxt(
  callId: string,
  segments: TranscriptSegment[],
  notes: string,
  summary?: string
): void {
  const header = [
    `AirDial / VMN Meeting Transcript`,
    `Call ID: ${callId}`,
    `Exported: ${new Date().toISOString()}`,
    `----------------------------------------`,
    '',
  ];
  const body = segments.map(
    (s) => `[${formatTimestampMs(s.timestampMs)}] ${s.speakerLabel}: ${s.text}`
  );
  const footer = [
    '',
    '----------------------------------------',
    'Meeting Notes:',
    notes || '(none)',
    ...(summary ? ['', 'Summary:', summary] : []),
  ];
  const blob = new Blob([[...header, ...body, ...footer].join('\n')], {
    type: 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vmn-transcript-${callId}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}
