import React, { useEffect, useRef, useState } from 'react';
import {
  Disc,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { CallState } from '../types/vmn';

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
}) => {
  const [muted, setMuted] = useState(false);
  const [videoOn, setVideoOn] = useState(call.type === 'video');
  const [screenSharing, setScreenSharing] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputIdx, setSelectedOutputIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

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

  const cycleAudioOutput = async () => {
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
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        background: 'rgba(9, 13, 22, 0.96)',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 24,
      }}
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase' }}>
            AirDial {call.type} Call · {call.state}
            {call.iceType && call.iceType !== 'unknown' ? ` · ICE: ${call.iceType}` : ''}
          </div>
          <h2 style={{ margin: '4px 0 0', fontSize: 22 }}>{call.peerName}</h2>
          <div style={{ fontSize: 13, opacity: 0.7 }}>{call.peerVmnId}</div>
        </div>
        {call.state !== 'ringing' && (
          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
            onClick={onToggleMinimize}
          >
            <Minimize2 size={16} /> Minimize
          </button>
        )}
      </div>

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
                width: 140,
                height: 190,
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
                width: 108,
                height: 108,
                borderRadius: '50%',
                background: 'var(--primary)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 38,
                fontWeight: 700,
                margin: '0 auto 14px',
              }}
            >
              {call.peerName.slice(0, 2).toUpperCase()}
            </div>
            <div style={{ fontSize: 28, fontWeight: 700 }}>
              {call.state === 'connected' ? formatDuration(elapsedSec) : call.state.toUpperCase()}
            </div>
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
        <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 12 }}>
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

          <button
            type="button"
            className="vmn-btn"
            style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none' }}
            onClick={cycleAudioOutput}
            title="Switch between Speaker, Earpiece, or Paired Bluetooth Headset"
          >
            <Volume2 size={16} />{' '}
            {audioOutputs[selectedOutputIdx]?.label
              ? audioOutputs[selectedOutputIdx].label.slice(0, 22)
              : 'Speaker / Bluetooth'}
          </button>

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
    </div>
  );
};

