import React, { useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  Disc,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Pause,
  Phone,
  PhoneOff,
  PictureInPicture2,
  Play,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
  Wifi,
} from 'lucide-react';
import { isAndroidNative, nativeCallBridge } from '../services/capacitorBridge';
import {
  exportTranscriptAsTxt,
  formatTimestampMs,
  isLiveSpeechRecognitionSupported,
  TranscriptSegment,
} from '../services/transcriptionService';
import { NetworkQualityStats } from '../services/webrtc';
import { CallState } from '../types/vmn';
import { AudioWaveform } from './ui/Primitives';

export interface ActiveCallUiState {
  callId: string;
  peerVmnId: string;
  peerName: string;
  type: 'audio' | 'video';
  direction: 'incoming' | 'outgoing';
  state: CallState;
  connectedAt?: number;
  iceType?: 'direct' | 'turn' | 'unknown';
  isRecording: boolean;
  peerIsRecording: boolean;
  isTranscribing?: boolean;
  peerIsTranscribing?: boolean;
  isHeld?: boolean;
  peerHeld?: boolean;
  networkStats?: NetworkQualityStats;
}

interface CallOverlayProps {
  call: ActiveCallUiState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  minimized: boolean;
  onToggleMinimize: () => void;
  onAccept: () => void;
  onReject: () => void;
  onEnd: () => void;
  onToggleMute: (muted: boolean) => void;
  onToggleVideo: (enabled: boolean) => void;
  onSwitchCamera: () => void;
  onToggleScreenShare?: () => Promise<boolean>;
  onToggleRecording: () => void;
  onToggleHold?: (held: boolean) => void;
  onVideoQualityChange?: (preset: 'auto' | '720p' | '360p') => void;
  transcriptSegments?: TranscriptSegment[];
  onToggleTranscription?: () => void;
  onSendFileP2P?: (file: File) => Promise<void>;
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  localStream,
  remoteStream,
  minimized,
  onToggleMinimize,
  onAccept,
  onReject,
  onEnd,
  onToggleMute,
  onToggleVideo,
  onSwitchCamera,
  onToggleScreenShare,
  onToggleRecording,
  onToggleHold,
  onVideoQualityChange,
  transcriptSegments = [],
  onToggleTranscription,
  onSendFileP2P,
}) => {
  const p2pFileInputRef = useRef<HTMLInputElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [videoOn, setVideoOn] = useState(call.type === 'video');
  const [screenSharing, setScreenSharing] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [videoQuality, setVideoQuality] = useState<'auto' | '720p' | '360p'>('auto');
  const [androidPipSupported, setAndroidPipSupported] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputIdx, setSelectedOutputIdx] = useState(0);
  const [nativeRoutes, setNativeRoutes] = useState<Array<'earpiece' | 'speaker' | 'bluetooth' | 'wired'>>([]);
  const [activeNativeRoute, setActiveNativeRoute] = useState<string>('earpiece');
  const [elapsedSec, setElapsedSec] = useState(0);
  const overlayContainerRef = useRef<HTMLDivElement | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, minimized]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.volume = 1.0;
      void remoteVideoRef.current.play().catch(() => undefined);
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.volume = 1.0;
      void remoteAudioRef.current.play().catch(() => undefined);
    }
  }, [remoteStream, minimized]);

  useEffect(() => {
    if (isAndroidNative()) {
      void nativeCallBridge.getAudioRoutes().then((res) => {
        setNativeRoutes(res.routes);
        setActiveNativeRoute(res.activeRoute);
      });
      void nativeCallBridge.isPipSupported().then(setAndroidPipSupported);
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    const refreshDevices = () => {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devs) => {
          setAudioOutputs(devs.filter((d) => d.kind === 'audiooutput'));
        })
        .catch(() => undefined);
    };
    refreshDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', refreshDevices);
    };
  }, [call.state]);

  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    if (!videoEl) return;
    const onEnterPip = () => setPipActive(true);
    const onLeavePip = () => setPipActive(false);
    videoEl.addEventListener('enterpictureinpicture', onEnterPip);
    videoEl.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      videoEl.removeEventListener('enterpictureinpicture', onEnterPip);
      videoEl.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [remoteStream, minimized]);

  const browserPipSupported =
    typeof document !== 'undefined' &&
    Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled);

  const handleToggleOsPip = async () => {
    if (isAndroidNative()) {
      if (androidPipSupported) {
        await nativeCallBridge.enterPip();
      }
      return;
    }
    const videoEl = remoteVideoRef.current as (HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<unknown>;
    }) | null;
    if (!videoEl || !browserPipSupported) return;
    try {
      const doc = document as Document & {
        pictureInPictureElement?: Element | null;
        exitPictureInPicture?: () => Promise<void>;
      };
      if (doc.pictureInPictureElement) {
        await doc.exitPictureInPicture?.();
      } else if (videoEl.requestPictureInPicture) {
        await videoEl.requestPictureInPicture();
      }
    } catch {
      // Browser denied PiP or video metadata not ready yet
    }
  };

  const handleToggleFullscreen = async () => {
    const el = overlayContainerRef.current;
    if (!el || typeof document === 'undefined') return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const cycleAudioOutput = async () => {
    if (isAndroidNative() && nativeRoutes.length > 0) {
      const idx = nativeRoutes.indexOf(activeNativeRoute as any);
      const nextRoute = nativeRoutes[(idx + 1) % nativeRoutes.length];
      try {
        const applied = await nativeCallBridge.setAudioRoute(nextRoute);
        setActiveNativeRoute(applied);
      } catch {
        // Ignore unavailable route
      }
      return;
    }
    if (audioOutputs.length === 0) return;
    const nextIdx = (selectedOutputIdx + 1) % audioOutputs.length;
    setSelectedOutputIdx(nextIdx);
    const chosen = audioOutputs[nextIdx];
    const applySink = async (el: HTMLMediaElement | null) => {
      const sinkEl = el as (HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }) | null;
      if (sinkEl?.setSinkId && chosen?.deviceId) {
        try {
          await sinkEl.setSinkId(chosen.deviceId);
        } catch {
          // Browser or device denied setSinkId
        }
      }
    };
    await Promise.all([applySink(remoteAudioRef.current), applySink(remoteVideoRef.current)]);
  };

  useEffect(() => {
    if (call.state !== 'connected' || !call.connectedAt) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - call.connectedAt!) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [call.state, call.connectedAt]);

  const formatDuration = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  if (minimized) {
    if (call.type === 'video') {
      return (
        <>
          <audio ref={remoteAudioRef} autoPlay playsInline />
          <div
            style={{
              position: 'fixed',
              bottom: 76,
              right: 16,
              zIndex: 60,
              width: 248,
              background: '#0f172a',
              color: '#f8fafc',
              borderRadius: 16,
              overflow: 'hidden',
              boxShadow: '0 14px 36px rgba(0,0,0,0.45)',
              border: '1px solid rgba(255,255,255,0.16)',
            }}
          >
            <div
              style={{ position: 'relative', width: '100%', height: 150, background: '#030712', cursor: 'pointer' }}
              onClick={onToggleMinimize}
              title="Tap to expand video call"
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                style={{
                  position: 'absolute',
                  bottom: 8,
                  right: 8,
                  width: 56,
                  height: 76,
                  objectFit: 'cover',
                  borderRadius: 8,
                  border: '1.5px solid rgba(255,255,255,0.45)',
                  background: '#000',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: 8,
                  left: 8,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(15, 23, 42, 0.78)',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                {call.peerName} · {call.state === 'connected' ? formatDuration(elapsedSec) : call.state}
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-around',
                alignItems: 'center',
                padding: '8px 6px',
                background: '#111827',
              }}
            >
              <button
                type="button"
                className={`vmn-btn ${muted ? 'vmn-btn-danger' : ''}`}
                style={{ padding: 6, borderRadius: 999 }}
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  onToggleMute(next);
                }}
                title={muted ? 'Unmute' : 'Mute'}
              >
                {muted ? <MicOff size={14} /> : <Mic size={14} />}
              </button>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: 6, borderRadius: 999 }}
                onClick={onSwitchCamera}
                title="Flip camera"
              >
                <RefreshCw size={14} />
              </button>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: 6, borderRadius: 999 }}
                onClick={onToggleMinimize}
                title="Expand call"
              >
                <Maximize2 size={14} />
              </button>
              <button
                type="button"
                className="vmn-btn vmn-btn-danger"
                style={{ padding: 6, borderRadius: 999 }}
                onClick={onEnd}
                title="End call"
              >
                <PhoneOff size={14} />
              </button>
            </div>
          </div>
        </>
      );
    }

    return (
      <>
        <audio ref={remoteAudioRef} autoPlay playsInline />
        <div
          style={{
            position: 'fixed',
            bottom: 76,
            right: 16,
            zIndex: 60,
            background: '#0f172a',
            color: '#fff',
            padding: '10px 12px',
            borderRadius: 16,
            boxShadow: '0 12px 30px rgba(0,0,0,0.4)',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              background: 'var(--primary)',
              display: 'grid',
              placeItems: 'center',
              fontSize: 13,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {call.peerName.slice(0, 2).toUpperCase()}
          </div>
          <div style={{ minWidth: 86, cursor: 'pointer' }} onClick={onToggleMinimize}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{call.peerName}</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>
              Audio · {call.state === 'connected' ? formatDuration(elapsedSec) : call.state}
            </div>
          </div>
          <button
            type="button"
            className={`vmn-btn ${muted ? 'vmn-btn-danger' : ''}`}
            style={{ padding: 6, borderRadius: 999 }}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              onToggleMute(next);
            }}
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <MicOff size={14} /> : <Mic size={14} />}
          </button>
          <button
            type="button"
            className="vmn-btn"
            style={{ padding: 6, borderRadius: 999 }}
            onClick={cycleAudioOutput}
            title="Switch speaker / output"
          >
            <Volume2 size={14} />
          </button>
          <button
            type="button"
            className="vmn-btn"
            style={{ padding: 6, borderRadius: 999 }}
            onClick={onToggleMinimize}
            title="Return to call"
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="vmn-btn vmn-btn-danger"
            style={{ padding: 6, borderRadius: 999 }}
            onClick={onEnd}
            title="End call"
          >
            <PhoneOff size={14} />
          </button>
        </div>
      </>
    );
  }

  return (
    <div
      className="vmn-call-stage"
      data-theme="dark"
      ref={overlayContainerRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 24,
      }}
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span>
              AirDial {call.type} Call · {call.state}
              {call.iceType && call.iceType !== 'unknown' ? ` · ICE: ${call.iceType}` : ''}
            </span>
            {call.networkStats && call.networkStats.quality !== 'unknown' && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 8px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 600,
                  background:
                    call.networkStats.quality === 'excellent' || call.networkStats.quality === 'good'
                      ? 'rgba(16, 185, 129, 0.2)'
                      : call.networkStats.quality === 'fair'
                        ? 'rgba(245, 158, 11, 0.2)'
                        : 'rgba(239, 68, 68, 0.22)',
                  color:
                    call.networkStats.quality === 'excellent' || call.networkStats.quality === 'good'
                      ? '#34d399'
                      : call.networkStats.quality === 'fair'
                        ? '#fbbf24'
                        : '#f87171',
                }}
              >
                <Wifi size={11} />
                {call.networkStats.quality}
                {call.networkStats.rttMs !== undefined ? ` · ${call.networkStats.rttMs}ms` : ''}
                {call.networkStats.packetLossPct !== undefined && call.networkStats.packetLossPct > 0
                  ? ` · ${call.networkStats.packetLossPct}% loss`
                  : ''}
              </span>
            )}
          </div>
          <h2 style={{ margin: '4px 0 0', fontSize: 22 }}>{call.peerName}</h2>
          {call.peerName !== call.peerVmnId && <small>{call.peerVmnId}</small>}
        </div>
        {call.state !== 'ringing' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {call.type === 'video' && call.state === 'connected' && (browserPipSupported || androidPipSupported) && (
              <button
                type="button"
                className="vmn-btn"
                style={{
                  background: pipActive ? '#2563eb' : 'rgba(255,255,255,0.12)',
                  color: '#fff',
                  border: 'none',
                }}
                onClick={handleToggleOsPip}
                title="OS Picture-in-Picture"
              >
                <PictureInPicture2 size={16} /> {pipActive ? 'Exit PiP' : 'PiP'}
              </button>
            )}
            {call.type === 'video' && typeof document !== 'undefined' && document.fullscreenEnabled && (
              <button
                type="button"
                className="vmn-btn"
                style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
                onClick={handleToggleFullscreen}
                title="Toggle Fullscreen"
              >
                <Maximize2 size={16} />
              </button>
            )}
            <button
              type="button"
              className="vmn-btn"
              style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
              onClick={onToggleMinimize}
            >
              <Minimize2 size={16} /> Minimize
            </button>
          </div>
        )}
      </div>

      {(call.isHeld || call.peerHeld) && (
        <div
          style={{
            alignSelf: 'center',
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(245, 158, 11, 0.22)',
            border: '1px solid #f59e0b',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {call.isHeld ? 'Call On Hold (Local)' : 'Peer placed call on hold'}
        </div>
      )}

      {(call.isTranscribing || call.peerIsTranscribing) && (
        <div
          style={{
            alignSelf: 'center',
            padding: '5px 12px',
            borderRadius: 999,
            background: 'rgba(99, 102, 241, 0.22)',
            border: '1px solid #818cf8',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          Live Transcription Active {call.peerIsTranscribing ? '(Peer transcribing · Consent notified)' : '(Peer notified)'}
        </div>
      )}

      {(call.isRecording || call.peerIsRecording) && (
        <div
          style={{
            alignSelf: 'center',
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(220, 38, 38, 0.25)',
            border: '1px solid #ef4444',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          ● Recording active {call.peerIsRecording ? '(Peer notified / recording)' : '(Local only)'}
        </div>
      )}

      <div
        style={{
          flex: 1,
          display: 'grid',
          placeItems: 'center',
          position: 'relative',
          margin: '16px 0',
        }}
      >
        {call.type === 'video' ? (
          <div
            style={{
              width: '100%',
              maxWidth: 820,
              height: '100%',
              maxHeight: 500,
              position: 'relative',
              borderRadius: 18,
              overflow: 'hidden',
              background: '#111827',
              border: '1px solid rgba(255,255,255,0.1)',
            }}
          >
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                position: 'absolute',
                bottom: 14,
                right: 14,
                width: 'min(30%, 8.75rem)',
                height: 'min(38%, 11.875rem)',
                objectFit: 'cover',
                borderRadius: 12,
                border: '2px solid rgba(255,255,255,0.3)',
                background: '#000',
              }}
            />
          </div>
        ) : (
          <div style={{ textAlign: 'center' }}>
            <div
              style={{
                width: 112,
                height: 112,
                borderRadius: '50%',
                background: 'linear-gradient(135deg, var(--primary), var(--secondary))',
                boxShadow: '0 0 0 8px rgba(117, 103, 248, 0.16), 0 18px 40px rgba(0, 0, 0, 0.45)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 38,
                fontWeight: 700,
                margin: '0 auto 18px',
              }}
            >
              {call.peerName.slice(0, 2).toUpperCase()}
            </div>
            <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 10 }}>
              {call.state === 'connected' ? formatDuration(elapsedSec) : call.state.toUpperCase()}
            </div>
            <AudioWaveform active={call.state === 'connected' && !call.isHeld && !muted} />
          </div>
        )}
      </div>

      {call.direction === 'incoming' && call.state === 'ringing' ? (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 28 }}>
          <button
            type="button"
            className="vmn-btn vmn-btn-danger"
            style={{ padding: '14px 28px', borderRadius: 999, fontSize: 15 }}
            onClick={onReject}
          >
            <PhoneOff size={18} /> Reject
          </button>
          <button
            type="button"
            className="vmn-btn vmn-btn-success"
            style={{ padding: '14px 28px', borderRadius: 999, fontSize: 15 }}
            onClick={onAccept}
          >
            <Phone size={18} /> Accept
          </button>
        </div>
      ) : (
        <div className="vmn-call-tools">
          <button
            type="button"
            className="vmn-btn"
            style={{ background: muted ? '#dc2626' : 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              onToggleMute(next);
            }}
          >
            {muted ? <MicOff size={16} /> : <Mic size={16} />} {muted ? 'Unmute' : 'Mute'}
          </button>

          {isAndroidNative() ? (
            <>
              <button
                type="button"
                className="vmn-btn"
                style={{
                  background: activeNativeRoute === 'speaker' ? '#2563eb' : 'rgba(255,255,255,0.12)',
                  color: '#fff',
                  border: 'none',
                }}
                onClick={async () => {
                  const next = activeNativeRoute === 'speaker' ? 'earpiece' : 'speaker';
                  const applied = await nativeCallBridge.setAudioRoute(next).catch(() => activeNativeRoute);
                  setActiveNativeRoute(applied);
                }}
                title="Toggle Android Speakerphone"
              >
                <Volume2 size={16} /> {activeNativeRoute === 'speaker' ? 'Speaker On' : 'Speaker'}
              </button>
              {nativeRoutes.includes('bluetooth') && (
                <button
                  type="button"
                  className="vmn-btn"
                  style={{
                    background: activeNativeRoute === 'bluetooth' ? '#2563eb' : 'rgba(255,255,255,0.12)',
                    color: '#fff',
                    border: 'none',
                  }}
                  onClick={async () => {
                    const next = activeNativeRoute === 'bluetooth' ? 'earpiece' : 'bluetooth';
                    const applied = await nativeCallBridge.setAudioRoute(next).catch(() => activeNativeRoute);
                    setActiveNativeRoute(applied);
                  }}
                  title="Route Audio to Bluetooth Headset"
                >
                  <Bluetooth size={16} /> Bluetooth
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="vmn-btn"
              style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
              onClick={cycleAudioOutput}
              title={
                typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
                  ? 'Switch audio output device'
                  : 'Audio output switching is managed by your OS/browser'
              }
            >
              <Volume2 size={16} />{' '}
              {audioOutputs[selectedOutputIdx]?.label
                ? audioOutputs[selectedOutputIdx].label.slice(0, 22)
                : 'Audio Output'}
            </button>
          )}

          {call.state === 'connected' && onToggleHold && (
            <button
              type="button"
              className="vmn-btn"
              style={{
                background: call.isHeld ? '#d97706' : 'rgba(255,255,255,0.12)',
                color: '#fff',
                border: 'none',
              }}
              onClick={() => onToggleHold(!call.isHeld)}
            >
              {call.isHeld ? <Play size={16} /> : <Pause size={16} />}{' '}
              {call.isHeld ? 'Resume' : 'Hold'}
            </button>
          )}

          {call.type === 'video' && (
            <>
              <button
                type="button"
                className="vmn-btn"
                style={{
                  background: !videoOn ? '#dc2626' : 'rgba(255,255,255,0.12)',
                  color: '#fff',
                  border: 'none',
                }}
                onClick={() => {
                  const next = !videoOn;
                  setVideoOn(next);
                  onToggleVideo(next);
                }}
              >
                {videoOn ? <Video size={16} /> : <VideoOff size={16} />} Camera
              </button>
              <button
                type="button"
                className="vmn-btn"
                style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
                onClick={onSwitchCamera}
              >
                <RefreshCw size={16} /> Flip
              </button>
              {onToggleScreenShare && (
                <button
                  type="button"
                  className="vmn-btn"
                  style={{
                    background: screenSharing ? '#2563eb' : 'rgba(255,255,255,0.12)',
                    color: '#fff',
                    border: 'none',
                  }}
                  onClick={async () => {
                    const active = await onToggleScreenShare();
                    setScreenSharing(active);
                  }}
                >
                  {screenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}{' '}
                  {screenSharing ? 'Stop Share' : 'Share Screen'}
                </button>
              )}
              {onVideoQualityChange && call.state === 'connected' && (
                <select
                  aria-label="Video quality"
                  value={videoQuality}
                  onChange={(e) => {
                    const next = e.target.value as 'auto' | '720p' | '360p';
                    setVideoQuality(next);
                    onVideoQualityChange(next);
                  }}
                  style={{
                    background: 'rgba(255,255,255,0.12)',
                    color: '#fff',
                    border: '1px solid rgba(255,255,255,0.2)',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                  }}
                >
                  <option value="auto" style={{ color: '#0f172a' }}>Quality: Auto</option>
                  <option value="720p" style={{ color: '#0f172a' }}>Quality: 720p</option>
                  <option value="360p" style={{ color: '#0f172a' }}>Quality: 360p</option>
                </select>
              )}
            </>
          )}

          {call.state === 'connected' && (
            <button
              type="button"
              className="vmn-btn"
              style={{
                background: call.isRecording ? '#dc2626' : 'rgba(255,255,255,0.12)',
                color: '#fff',
                border: 'none',
              }}
              onClick={onToggleRecording}
            >
              <Disc size={16} /> {call.isRecording ? 'Stop Rec' : 'Record'}
            </button>
          )}

          {call.state === 'connected' && onSendFileP2P && (
            <>
              <input
                ref={p2pFileInputRef}
                type="file"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void onSendFileP2P(f);
                }}
              />
              <button
                type="button"
                className="vmn-btn"
                style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
                onClick={() => p2pFileInputRef.current?.click()}
                title="Send file directly P2P over WebRTC DataChannel"
              >
                Send File (P2P)
              </button>
            </>
          )}

          {call.state === 'connected' && onToggleTranscription && (
            <button
              type="button"
              className="vmn-btn"
              style={{
                background: call.isTranscribing ? '#4f46e5' : 'rgba(255,255,255,0.12)',
                color: '#fff',
                border: 'none',
              }}
              onClick={() => {
                onToggleTranscription();
                setShowTranscriptDrawer(true);
              }}
              title={
                isLiveSpeechRecognitionSupported()
                  ? 'Start/stop consent-based live transcription'
                  : 'Live speech recognition unsupported in this browser; opens transcript panel'
              }
            >
              {call.isTranscribing ? 'Stop Transcript' : 'Transcribe'}
            </button>
          )}

          <button
            type="button"
            className="vmn-btn vmn-btn-danger"
            style={{ padding: '10px 22px', borderRadius: 999 }}
            onClick={onEnd}
          >
            <PhoneOff size={16} /> End Call
          </button>
        </div>
      )}

      {showTranscriptDrawer && (
        <div
          style={{
            marginTop: 10,
            background: 'rgba(15, 23, 42, 0.92)',
            border: '1px solid rgba(255,255,255,0.16)',
            borderRadius: 12,
            padding: 12,
            maxHeight: 160,
            overflowY: 'auto',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <strong>Live Transcript ({transcriptSegments.length})</strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: '4px 8px', fontSize: 11 }}
                onClick={() => exportTranscriptAsTxt(call.callId, transcriptSegments, '')}
              >
                Export TXT
              </button>
              <button
                type="button"
                className="vmn-btn"
                style={{ padding: '4px 8px', fontSize: 11 }}
                onClick={() => setShowTranscriptDrawer(false)}
              >
                Hide
              </button>
            </div>
          </div>
          {transcriptSegments.length === 0 ? (
            <div style={{ opacity: 0.7 }}>
              {isLiveSpeechRecognitionSupported()
                ? 'Listening for speech...'
                : 'Live browser speech recognition is unavailable here. Notes & post-call transcripts can be added in Call History -> Details.'}
            </div>
          ) : (
            transcriptSegments.map((s) => (
              <div key={s.id} style={{ marginBottom: 4 }}>
                <span style={{ opacity: 0.7 }}>[{formatTimestampMs(s.timestampMs)}]</span>{' '}
                <strong>{s.speakerLabel}:</strong> {s.text}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

