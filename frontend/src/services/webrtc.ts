import { apiRequest } from './api';
import { getSocket } from './socket';

export interface WebRtcCallbacks {
  onLocalStream: (stream: MediaStream) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMediaConnected: (iceType: 'direct' | 'turn' | 'unknown') => void;
  onReconnecting: () => void;
  onFailed: (reason: string) => void;
}

export interface WebRtcSignalingTransport {
  sendOffer(callId: string, toVmnId: string, sdp: RTCSessionDescriptionInit): void;
  sendAnswer(callId: string, toVmnId: string, sdp: RTCSessionDescriptionInit): void;
  sendIceCandidate(callId: string, toVmnId: string, candidate: RTCIceCandidateInit): void;
  sendMediaVerified(callId: string, iceType: 'direct' | 'turn' | 'unknown'): void;
  sendReconnecting(callId: string): void;
  fetchIceServers(): Promise<RTCIceServer[]>;
}

const defaultSocketSignaling: WebRtcSignalingTransport = {
  sendOffer(callId, toVmnId, sdp) {
    getSocket()?.emit('webrtc:offer', { callId, toVmnId, sdp });
  },
  sendAnswer(callId, toVmnId, sdp) {
    getSocket()?.emit('webrtc:answer', { callId, toVmnId, sdp });
  },
  sendIceCandidate(callId, toVmnId, candidate) {
    getSocket()?.emit('webrtc:ice-candidate', { callId, toVmnId, candidate });
  },
  sendMediaVerified(callId, iceType) {
    getSocket()?.emit('call:media-verified', { callId, iceType });
  },
  sendReconnecting(callId) {
    getSocket()?.emit('call:reconnecting', { callId });
  },
  async fetchIceServers() {
    let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
    try {
      const cfg = await apiRequest<{ iceServers: RTCIceServer[] }>('/api/calls/ice-config');
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
        iceServers = cfg.iceServers;
      }
    } catch {
      // Fallback to default STUN
    }
    return iceServers;
  },
};

export class VmnWebRtcEngine {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private isScreenSharing = false;
  private remoteStream: MediaStream | null = null;
  private callId = '';
  private peerVmnId = '';
  private callType: 'audio' | 'video' = 'audio';
  private facingMode: 'user' | 'environment' = 'user';
  private mediaVerified = false;
  private callbacks: WebRtcCallbacks;
  private signaling: WebRtcSignalingTransport;
  private pendingOffer: RTCSessionDescriptionInit | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];

  constructor(callbacks: WebRtcCallbacks, signaling: WebRtcSignalingTransport = defaultSocketSignaling) {
    this.callbacks = callbacks;
    this.signaling = signaling;
  }

  setSignalingTransport(signaling: WebRtcSignalingTransport) {
    this.signaling = signaling;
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
    this.remoteStream = typeof MediaStream !== 'undefined' ? new MediaStream() : null;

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

    // 2. Fetch ICE servers via signaling transport (STUN/TURN for internet, empty for local Wi-Fi Direct)
    const iceServers = await this.signaling.fetchIceServers();

    // 3. Create RTCPeerConnection
    this.pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });

    for (const track of this.localStream.getTracks()) {
      this.pc.addTrack(track, this.localStream);
    }

    this.pc.ontrack = (event) => {
      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }
      const incomingTracks =
        event.streams[0]?.getTracks().length ? event.streams[0].getTracks() : [event.track];
      incomingTracks.forEach((t) => {
        if (this.remoteStream && !this.remoteStream.getTracks().some((rt) => rt.id === t.id)) {
          this.remoteStream.addTrack(t);
        }
      });
      // Pass a fresh MediaStream reference so React state updates and attaches tracks immediately
      this.callbacks.onRemoteStream(new MediaStream(this.remoteStream.getTracks()));
    };

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.signaling.sendIceCandidate(this.callId, this.peerVmnId, event.candidate);
      }
    };

    this.pc.oniceconnectionstatechange = async () => {
      if (!this.pc) return;
      const state = this.pc.iceConnectionState;

      if ((state === 'connected' || state === 'completed') && !this.mediaVerified) {
        this.mediaVerified = true;
        const iceType = await this.detectIceType();
        this.signaling.sendMediaVerified(this.callId, iceType);
        this.callbacks.onMediaConnected(iceType);
      } else if (state === 'disconnected') {
        this.callbacks.onReconnecting();
        this.signaling.sendReconnecting(this.callId);
        if (isInitiator) {
          this.restartIce().catch(() => undefined);
        }
      } else if (state === 'failed') {
        this.callbacks.onFailed('WebRTC ICE connection failed');
      }
    };

    if (isInitiator) {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.signaling.sendOffer(this.callId, this.peerVmnId, offer);
    } else if (this.pendingOffer) {
      const queuedOffer = this.pendingOffer;
      this.pendingOffer = null;
      await this.handleOffer(queuedOffer);
    }
  }

  private async flushPendingCandidates(): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) return;
    const list = [...this.pendingCandidates];
    this.pendingCandidates = [];
    for (const c of list) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidates
      }
    }
  }

  async handleOffer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) {
      this.pendingOffer = sdp;
      return;
    }
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingCandidates();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.signaling.sendAnswer(this.callId, this.peerVmnId, answer);
  }

  async handleAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushPendingCandidates();
  }

  async handleIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingCandidates.push(candidate);
      return;
    }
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
    this.signaling.sendOffer(this.callId, this.peerVmnId, offer);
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

  private getVideoSender(): RTCRtpSender | undefined {
    if (!this.pc) return undefined;
    return (
      this.pc.getSenders().find((s) => s.track?.kind === 'video') ||
      this.pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video')?.sender
    );
  }

  async switchCamera(): Promise<void> {
    if (this.callType !== 'video' || !this.pc || !this.localStream) return;
    const sender = this.getVideoSender();
    if (this.isScreenSharing) {
      this.stopScreenShareInternal(sender);
    }

    const prevFacing = this.facingMode;
    const nextFacing = prevFacing === 'user' ? 'environment' : 'user';
    this.facingMode = nextFacing;

    const prevTracks = this.localStream.getVideoTracks();
    const prevDeviceId = prevTracks[0]?.getSettings?.().deviceId;

    let newStream: MediaStream | null = null;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing } },
      });
    } catch {
      // On many Android phones/WebViews, the active camera must be stopped before opening the other camera
      prevTracks.forEach((t) => t.stop());
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: nextFacing } },
        });
      } catch {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          if (videoInputs.length >= 2) {
            const currentIdx = videoInputs.findIndex((d) => d.deviceId === prevDeviceId);
            const nextDevice = videoInputs[(currentIdx + 1) % videoInputs.length];
            newStream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: nextDevice.deviceId } },
            });
          }
        } catch {
          // Fall through to restore previous camera
        }
      }
    }

    const newTrack = newStream?.getVideoTracks()[0];
    if (!newTrack) {
      this.facingMode = prevFacing;
      // Restore previous camera if we stopped it while probing
      if (prevTracks.every((t) => t.readyState === 'ended')) {
        try {
          const restored = await navigator.mediaDevices.getUserMedia({
            video: prevDeviceId ? { deviceId: { ideal: prevDeviceId } } : { facingMode: prevFacing },
          });
          const restoredTrack = restored.getVideoTracks()[0];
          if (restoredTrack) {
            prevTracks.forEach((t) => this.localStream?.removeTrack(t));
            this.localStream.addTrack(restoredTrack);
            if (sender) await sender.replaceTrack(restoredTrack);
            this.callbacks.onLocalStream(this.localStream);
          }
        } catch {
          // Ignore restore failure
        }
      }
      throw new Error('No secondary camera available on this device');
    }

    if (sender) {
      await sender.replaceTrack(newTrack);
    }

    prevTracks.forEach((t) => {
      if (t.readyState !== 'ended') t.stop();
      this.localStream?.removeTrack(t);
    });
    this.localStream.addTrack(newTrack);
    this.callbacks.onLocalStream(this.localStream);
  }

  async toggleScreenShare(): Promise<boolean> {
    if (!this.pc || !this.localStream) return false;
    const sender = this.getVideoSender();
    if (!sender) {
      throw new Error('Screen sharing is only available in video calls');
    }

    if (this.isScreenSharing) {
      this.stopScreenShareInternal(sender);
      return false;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Screen sharing is not supported in this browser/WebView');
    }

    let displayStream: MediaStream;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        throw new Error('Screen share cancelled or permission denied');
      }
      throw err instanceof Error ? err : new Error('Unable to start screen share');
    }

    const screenTrack = displayStream.getVideoTracks()[0];
    if (!screenTrack) return false;

    this.screenStream = displayStream;
    this.isScreenSharing = true;
    await sender.replaceTrack(screenTrack);
    this.callbacks.onLocalStream(displayStream);

    screenTrack.onended = () => {
      if (this.isScreenSharing) {
        this.stopScreenShareInternal(this.getVideoSender());
      }
    };
    return true;
  }

  private stopScreenShareInternal(sender?: RTCRtpSender) {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
    this.isScreenSharing = false;
    const camTrack = this.localStream?.getVideoTracks()[0];
    if (sender && camTrack) {
      void sender.replaceTrack(camTrack);
    }
    if (this.localStream) {
      this.callbacks.onLocalStream(this.localStream);
    }
  }

  getCombinedRecordingStream(): MediaStream | null {
    const tracks: MediaStreamTrack[] = [];
    this.localStream?.getTracks().forEach((t) => tracks.push(t));
    this.remoteStream?.getTracks().forEach((t) => tracks.push(t));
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
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
    this.isScreenSharing = false;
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
    this.remoteStream = typeof MediaStream !== 'undefined' ? new MediaStream() : null;
    this.mediaVerified = false;
    this.pendingOffer = null;
    this.pendingCandidates = [];
  }
}

