import { apiRequest } from './api';
import { getSocket } from './socket';

export interface NetworkQualityStats {
  quality: 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';
  rttMs?: number;
  packetLossPct?: number;
  jitterMs?: number;
  iceType: 'direct' | 'turn' | 'unknown';
}

export interface WebRtcCallbacks {
  onLocalStream: (stream: MediaStream) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onMediaConnected: (iceType: 'direct' | 'turn' | 'unknown') => void;
  onReconnecting: () => void;
  onFailed: (reason: string) => void;
  onNetworkStats?: (stats: NetworkQualityStats) => void;
  onFileReceived?: (file: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    dataUrl: string;
  }) => void;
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
  private statsTimer: number | null = null;
  private userMuted = false;
  private userVideoEnabled = true;
  private isHeld = false;
  private lastIceType: 'direct' | 'turn' | 'unknown' = 'unknown';
  private fileChannel: RTCDataChannel | null = null;
  private incomingFileBuffers = new Map<
    string,
    { fileName: string; mimeType: string; sizeBytes: number; totalChunks: number; chunks: string[] }
  >();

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
        this.lastIceType = iceType;
        this.signaling.sendMediaVerified(this.callId, iceType);
        this.callbacks.onMediaConnected(iceType);
        this.startStatsMonitor();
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
      const dc = this.pc.createDataChannel('vmn-file-transfer');
      this.setupFileDataChannel(dc);
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.signaling.sendOffer(this.callId, this.peerVmnId, offer);
    } else {
      this.pc.ondatachannel = (ev) => {
        if (ev.channel.label === 'vmn-file-transfer') {
          this.setupFileDataChannel(ev.channel);
        }
      };
      if (this.pendingOffer) {
        const queuedOffer = this.pendingOffer;
        this.pendingOffer = null;
        await this.handleOffer(queuedOffer);
      }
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
    this.userMuted = muted;
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !muted && !this.isHeld;
    });
  }

  setVideoEnabled(enabled: boolean) {
    this.userVideoEnabled = enabled;
    this.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = enabled && !this.isHeld;
    });
  }

  setHeld(held: boolean) {
    this.isHeld = held;
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !held && !this.userMuted;
    });
    this.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = !held && this.userVideoEnabled;
    });
  }

  async setVideoQuality(preset: 'auto' | '720p' | '360p'): Promise<void> {
    const sender = this.getVideoSender();
    if (!sender) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (preset === '360p') {
        params.encodings[0].maxBitrate = 450_000;
        params.encodings[0].scaleResolutionDownBy = 2;
      } else if (preset === '720p') {
        params.encodings[0].maxBitrate = 1_500_000;
        params.encodings[0].scaleResolutionDownBy = 1;
      } else {
        delete params.encodings[0].maxBitrate;
        delete params.encodings[0].scaleResolutionDownBy;
      }
      await sender.setParameters(params);
    } catch {
      // Some browsers restrict runtime setParameters
    }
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

  private startStatsMonitor() {
    this.stopStatsMonitor();
    if (typeof window === 'undefined' || !this.callbacks.onNetworkStats) return;
    this.statsTimer = window.setInterval(() => {
      void this.collectAndEmitStats();
    }, 2000);
    void this.collectAndEmitStats();
  }

  private stopStatsMonitor() {
    if (this.statsTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async collectAndEmitStats(): Promise<void> {
    if (!this.pc || !this.callbacks.onNetworkStats) return;
    try {
      const stats = await this.pc.getStats();
      let rttMs: number | undefined;
      let packetsLost = 0;
      let packetsReceived = 0;
      let jitterMs: number | undefined;
      let iceType = this.lastIceType;

      for (const report of stats.values()) {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          if (typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
          const local = stats.get(report.localCandidateId);
          const remote = stats.get(report.remoteCandidateId);
          if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') {
            iceType = 'turn';
          } else if (local || remote) {
            iceType = 'direct';
          }
        } else if (report.type === 'inbound-rtp' && !report.isRemote) {
          packetsLost += Number(report.packetsLost || 0);
          packetsReceived += Number(report.packetsReceived || 0);
          if (typeof report.jitter === 'number') {
            jitterMs = Math.round(report.jitter * 1000);
          }
        }
      }

      const total = packetsLost + packetsReceived;
      const packetLossPct = total > 0 ? Number(((packetsLost / total) * 100).toFixed(1)) : 0;

      let quality: NetworkQualityStats['quality'] = 'unknown';
      if (rttMs !== undefined) {
        if (rttMs <= 100 && packetLossPct < 1) quality = 'excellent';
        else if (rttMs <= 220 && packetLossPct < 3) quality = 'good';
        else if (rttMs <= 400 && packetLossPct < 8) quality = 'fair';
        else quality = 'poor';
      } else if (total > 0) {
        quality = packetLossPct < 1 ? 'excellent' : packetLossPct < 5 ? 'good' : 'poor';
      }

      this.callbacks.onNetworkStats({
        quality,
        rttMs,
        packetLossPct,
        jitterMs,
        iceType,
      });
    } catch {
      // Non-fatal stats error
    }
  }

  private setupFileDataChannel(dc: RTCDataChannel) {
    this.fileChannel = dc;
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || '{}'));
        if (msg.type === 'file-chunk' && msg.transferId) {
          let entry = this.incomingFileBuffers.get(msg.transferId);
          if (!entry) {
            entry = {
              fileName: String(msg.fileName || 'file'),
              mimeType: String(msg.mimeType || 'application/octet-stream'),
              sizeBytes: Number(msg.sizeBytes || 0),
              totalChunks: Number(msg.totalChunks || 1),
              chunks: new Array(Number(msg.totalChunks || 1)).fill(''),
            };
            this.incomingFileBuffers.set(msg.transferId, entry);
          }
          entry.chunks[Number(msg.index || 0)] = String(msg.data || '');
          if (entry.chunks.every((c) => c.length > 0)) {
            this.incomingFileBuffers.delete(msg.transferId);
            this.callbacks.onFileReceived?.({
              fileName: entry.fileName,
              mimeType: entry.mimeType,
              sizeBytes: entry.sizeBytes,
              dataUrl: entry.chunks.join(''),
            });
          }
        }
      } catch {
        // Ignore malformed data channel frame
      }
    };
  }

  async sendFileP2P(file: File): Promise<void> {
    if (!this.fileChannel || this.fileChannel.readyState !== 'open') {
      throw new Error('P2P file channel is not open yet');
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
    const CHUNK_SIZE = 16000;
    const totalChunks = Math.max(1, Math.ceil(dataUrl.length / CHUNK_SIZE));
    const transferId = `p2p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    for (let i = 0; i < totalChunks; i++) {
      const chunk = dataUrl.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      this.fileChannel.send(
        JSON.stringify({
          type: 'file-chunk',
          transferId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          index: i,
          totalChunks,
          data: chunk,
        })
      );
    }
  }

  cleanup() {
    this.stopStatsMonitor();
    if (this.fileChannel) {
      try {
        this.fileChannel.close();
      } catch {
        // Ignore
      }
      this.fileChannel = null;
    }
    this.incomingFileBuffers.clear();
    this.userMuted = false;
    this.userVideoEnabled = true;
    this.isHeld = false;
    this.lastIceType = 'unknown';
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

