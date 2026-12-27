import { apiRequest } from './api';

export interface AiVoicemailSession {
  assistantId: string;
  openRingUrl: string;
  webrtcOfferUrl: string;
  firstMessage: string;
  timeoutSec: number;
  calleeVmnId: string;
  calleeName: string;
  callId: string;
}

export async function requestVoicemailFallback(callId: string): Promise<AiVoicemailSession> {
  const res = await apiRequest<{ ok: boolean; session: AiVoicemailSession }>(
    '/api/calls/voicemail-fallback',
    {
      method: 'POST',
      body: JSON.stringify({ callId }),
    }
  );
  return res.session;
}

/**
 * Connects the caller's microphone audio track directly to OpenRing's browser WebRTC
 * endpoint after an outgoing call goes unanswered past the configured threshold.
 */
export async function connectToOpenRingVoicemail(
  session: AiVoicemailSession,
  onRemoteStream: (stream: MediaStream) => void,
  onLocalStream?: (stream: MediaStream) => void
): Promise<{ cleanup: () => void }> {
  const localAudio = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
  onLocalStream?.(localAudio);

  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  localAudio.getTracks().forEach((track) => {
    pc.addTrack(track, localAudio);
  });

  const remoteStream = new MediaStream();
  pc.ontrack = (ev) => {
    const stream = ev.streams[0] || remoteStream;
    if (!ev.streams[0]) {
      remoteStream.addTrack(ev.track);
    }
    onRemoteStream(stream);
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  // Wait briefly for ICE gathering to complete so the SDP offer has host/srflx candidates
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timer = window.setTimeout(resolve, 1500);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer);
        resolve();
      }
    };
  });

  const offerRes = await fetch(session.webrtcOfferUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assistantId: session.assistantId,
      sdp: pc.localDescription?.sdp,
      type: pc.localDescription?.type || 'offer',
    }),
  });

  if (!offerRes.ok) {
    localAudio.getTracks().forEach((t) => t.stop());
    pc.close();
    throw new Error(`OpenRing WebRTC offer failed (HTTP ${offerRes.status})`);
  }

  const answerData = (await offerRes.json()) as { sdp: string; type?: RTCSdpType };
  await pc.setRemoteDescription(
    new RTCSessionDescription({
      type: answerData.type || 'answer',
      sdp: answerData.sdp,
    })
  );

  return {
    cleanup: () => {
      localAudio.getTracks().forEach((t) => t.stop());
      pc.close();
    },
  };
}

