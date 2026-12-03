import { apiRequest } from './api';
import { getSocket } from './socket';

export interface WebRtcCallbacks {
  onLocalStream: (stream: MediaStream) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMediaConnected: (iceType: 'direct' | 'turn' | 'unknown') => void;
  onReconnecting: () => void;
  onFailed: (reason: string) => void;
}

export class VmnWebRtcEngine {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream = new MediaStream();
  private callId = '';
  private peerVmnId = '';
  private callType: 'audio' | 'video' = 'audio';
  private facingMode: 'user' | 'environment' = 'user';
  private mediaVerified = false;
  private callbacks: WebRtcCallbacks;

  constructor(callbacks: WebRtcCallbacks) {
    this.callbacks = callbacks;
  }

  async start(
    callId: string,
    peerVmnId: string,
    callType: 'audio' | 'video',
    isInitiator: boolean
  ): Promise<void> {
    this.cleanup();
    this.callId = callId;
    this.peerVmnId = peerVmnId;
    this.callType = callType;
    this.mediaVerified = false;
    this.remoteStream = new MediaStream();

    // 1. Acquire local media
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video:
          callType === 'video'
            ? { facingMode: this.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      });
      this.callbacks.onLocalStream(this.localStream);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Microphone/Camera permission denied or unavailable';
      this.callbacks.onFailed(msg);
      throw err;
    }

    // 2. Fetch STUN/TURN ICE servers from backend
    let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
    try {
      const cfg = await apiRequest<{ iceServers: RTCIceServer[] }>('/api/calls/ice-config');
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        iceServers = cfg.iceServers;
      }
    } catch {
      // Fallback to default STUN
    }

    // 3. Create RTCPeerConnection
    this.pc = new RTCPeerConnection({ iceServers });

    for (const track of this.localStream.getTracks()) {
      this.pc.addTrack(track, this.localStream);
    }

    this.pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((t) => {
        if (!this.remoteStream.getTracks().some((rt) => rt.id === t.id)) {
          this.remoteStream.addTrack(t);
        }
      });
      this.callbacks.onRemoteStream(this.remoteStream);
    };

    const socket = getSocket();

    this.pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('webrtc:ice-candidate', {
          callId: this.callId,
          toVmnId: this.peerVmnId,
          candidate: event.candidate,
        });
      }
    };

    this.pc.oniceconnectionstatechange = async () => {
      if (!this.pc) return;
      const state = this.pc.iceConnectionState;

      if ((state === 'connected' || state === 'completed') && !this.mediaVerified) {
        this.mediaVerified = true;
        const iceType = await this.detectIceType();
        socket?.emit('call:media-verified', { callId: this.callId, iceType });
        this.callbacks.onMediaConnected(iceType);
      } else if (state === 'disconnected') {
        this.callbacks.onReconnecting();
        socket?.emit('call:reconnecting', { callId: this.callId });
        if (isInitiator) {
          this.restartIce().catch(() => undefined);
        }
      } else if (state === 'failed') {
        this.callbacks.onFailed('WebRTC ICE connection failed');
      }
    };

    if (isInitiator && socket) {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      socket.emit('webrtc:offer', {
        callId: this.callId,
        toVmnId: this.peerVmnId,
        sdp: offer,
      });
    }
  }

  async handleOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    getSocket()?.emit('webrtc:answer', {
      callId: this.callId,
      toVmnId: this.peerVmnId,
      sdp: answer,
    });
  }

  async handleAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
  }

  async handleIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc) return;
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore late/stale candidates
    }
  }

  async restartIce(): Promise<void> {
    if (!this.pc) return;
    const offer = await this.pc.createOffer({ iceRestart: true });
    await this.pc.setLocalDescription(offer);
    getSocket()?.emit('webrtc:offer', {
      callId: this.callId,
      toVmnId: this.peerVmnId,
      sdp: offer,
    });
  }

  setMuted(muted: boolean) {
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
  }

  setVideoEnabled(enabled: boolean) {
    this.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = enabled;
    });
  }

  async switchCamera(): Promise<void> {
    if (this.callType !== 'video' || !this.pc || !this.localStream) return;
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: this.facingMode },
    });
    const newTrack = newStream.getVideoTracks()[0];
    if (!newTrack) return;

    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (sender) {
      await sender.replaceTrack(newTrack);
    }

    this.localStream.getVideoTracks().forEach((t) => {
      t.stop();
      this.localStream?.removeTrack(t);
    });
    this.localStream.addTrack(newTrack);
    this.callbacks.onLocalStream(this.localStream);
  }

  getCombinedRecordingStream(): MediaStream | null {
    const tracks: MediaStreamTrack[] = [];
    this.localStream?.getTracks().forEach((t) => tracks.push(t));
    this.remoteStream.getTracks().forEach((t) => tracks.push(t));
    return tracks.length > 0 ? new MediaStream(tracks) : null;
  }

  private async detectIceType(): Promise<'direct' | 'turn' | 'unknown'> {
    if (!this.pc) return 'unknown';
    try {
      const stats = await this.pc.getStats();
      for (const report of stats.values()) {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          const local = stats.get(report.localCandidateId);
          const remote = stats.get(report.remoteCandidateId);
          if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') {
            return 'turn';
          }
          return 'direct';
        }
      }
    } catch {
      return 'unknown';
    }
    return 'unknown';
  }

  cleanup() {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ontrack = null;
      this.pc.close();
      this.pc = null;
    }
    this.remoteStream = new MediaStream();
    this.mediaVerified = false;
  }
}

