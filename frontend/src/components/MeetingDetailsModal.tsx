import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  FileText,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { getMeetingArtifactLocal, saveMeetingArtifactLocal } from '../services/offlineDb';
import {
  exportTranscriptAsTxt,
  formatTimestampMs,
  generateLocalExtractiveSummary,
  TranscriptSegment,
} from '../services/transcriptionService';
import { CallRecordItem } from '../types/vmn';

interface MeetingDetailsModalProps {
  call: CallRecordItem;
  myVmnId: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type DetailTab = 'overview' | 'participants' | 'transcript' | 'notes' | 'recording';

export const MeetingDetailsModal: React.FC<MeetingDetailsModalProps> = ({
  call,
  myVmnId,
  onClose,
  onToast,
}) => {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState('');
  const [summary, setSummary] = useState('');
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [recordings, setRecordings] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const local = await getMeetingArtifactLocal(call.callId).catch(() => undefined);
      if (local && active) {
        setNotes(local.notes || '');
        setSummary(local.summary || '');
        setSegments(local.transcriptSegments || []);
      }
      try {
        const res = await apiRequest<{
          artifact?: { notes?: string; summary?: string; transcriptSegments?: TranscriptSegment[] };
          recordings?: any[];
        }>(`/api/calls/${encodeURIComponent(call.callId)}/details`);
        if (!active) return;
        if (res.artifact) {
          setNotes(res.artifact.notes || local?.notes || '');
          setSummary(res.artifact.summary || local?.summary || '');
          if (res.artifact.transcriptSegments && res.artifact.transcriptSegments.length > 0) {
            setSegments(res.artifact.transcriptSegments);
          }
        }
        setRecordings(res.recordings || []);
      } catch {
        // Offline fallback already loaded from IndexedDB
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [call.callId]);

  const handleSave = async (nextNotes = notes, nextSummary = summary, nextSegments = segments) => {
    setSaving(true);
    try {
      await saveMeetingArtifactLocal({
        callId: call.callId,
        notes: nextNotes,
        summary: nextSummary,
        transcriptSegments: nextSegments,
        updatedAt: new Date().toISOString(),
      });
      await apiRequest(`/api/calls/${encodeURIComponent(call.callId)}/notes`, {
        method: 'PUT',
        body: JSON.stringify({
          notes: nextNotes,
          summary: nextSummary,
          transcriptSegments: nextSegments,
        }),
      }).catch(() => undefined);
      onToast('Meeting notes & transcript saved');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTranscript = async () => {
    setSegments([]);
    setSummary('');
    await saveMeetingArtifactLocal({
      callId: call.callId,
      notes,
      summary: '',
      transcriptSegments: [],
      updatedAt: new Date().toISOString(),
    });
    await apiRequest(`/api/calls/${encodeURIComponent(call.callId)}/transcript`, {
      method: 'DELETE',
    }).catch(() => undefined);
    onToast('Transcript deleted');
  };

  const filteredSegments = segments.filter((s) =>
    !searchQuery.trim()
      ? true
      : s.text.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.speakerLabel.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const peerVmnId = call.callerVmnId === myVmnId ? call.calleeVmnId : call.callerVmnId;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(6px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        className="vmn-card"
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ margin: 0 }}>Meeting Details</h3>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {call.type.toUpperCase()} · {call.state} · {call.callId}
            </div>
          </div>
          <button type="button" className="vmn-btn" onClick={onClose} aria-label="Close details">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              ['overview', 'Overview'],
              ['participants', 'Participants'],
              ['transcript', `Transcript (${segments.length})`],
              ['notes', 'Notes'],
              ['recording', `Recording (${recordings.length})`],
            ] as Array<[DetailTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`vmn-btn ${tab === id ? 'vmn-btn-primary' : ''}`}
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', minHeight: 220 }}>
          {loading && <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading details...</div>}

          {!loading && tab === 'overview' && (
            <div style={{ display: 'grid', gap: 10, fontSize: 13 }}>
              <div><strong>Direction:</strong> {call.callerVmnId === myVmnId ? 'Outgoing' : 'Incoming'}</div>
              <div><strong>Peer VMN ID:</strong> {peerVmnId}</div>
              <div><strong>Type:</strong> {call.type} ({call.transport})</div>
              <div><strong>Status:</strong> {call.state}</div>
              <div><strong>Duration:</strong> {call.durationSeconds}s</div>
              <div><strong>ICE Path:</strong> {call.iceType}</div>
              <div><strong>Initiated:</strong> {new Date(call.initiatedAt).toLocaleString()}</div>
            </div>
          )}

          {!loading && tab === 'participants' && (
            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, background: 'var(--surface-alt)' }}>
                <Users size={16} />
                <div>
                  <div style={{ fontWeight: 600 }}>{call.callerVmnId} {call.callerVmnId === myVmnId ? '(You)' : ''}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Caller</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, background: 'var(--surface-alt)' }}>
                <Users size={16} />
                <div>
                  <div style={{ fontWeight: 600 }}>{call.calleeVmnId} {call.calleeVmnId === myVmnId ? '(You)' : ''}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Callee</div>
                </div>
              </div>
            </div>
          )}

          {!loading && tab === 'transcript' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 160 }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
                  <input
                    className="vmn-input"
                    style={{ paddingLeft: 30 }}
                    placeholder="Search transcript..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="vmn-btn"
                  onClick={() => {
                    const text = segments
                      .map((s) => `[${formatTimestampMs(s.timestampMs)}] ${s.speakerLabel}: ${s.text}`)
                      .join('\n');
                    void navigator.clipboard?.writeText(text);
                    onToast('Transcript copied');
                  }}
                >
                  <Copy size={14} /> Copy
                </button>
                <button
                  type="button"
                  className="vmn-btn"
                  onClick={() => exportTranscriptAsTxt(call.callId, segments, notes, summary)}
                >
                  <Download size={14} /> TXT
                </button>
                <button
                  type="button"
                  className="vmn-btn"
                  onClick={() => {
                    const nextSum = generateLocalExtractiveSummary(segments);
                    setSummary(nextSum);
                    void handleSave(notes, nextSum, segments);
                  }}
                >
                  <Sparkles size={14} /> Local Summary
                </button>
                {segments.length > 0 && (
                  <button type="button" className="vmn-btn vmn-btn-danger" onClick={handleDeleteTranscript}>
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>

              {summary && (
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'inherit',
                    fontSize: 12,
                    padding: 10,
                    borderRadius: 10,
                    background: 'var(--surface-alt)',
                    border: '1px solid var(--border)',
                    margin: 0,
                  }}
                >
                  {summary}
                </pre>
              )}

              {filteredSegments.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13, padding: '16px 0' }}>
                  No transcript segments recorded for this call.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {filteredSegments.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'var(--surface-alt)',
                        fontSize: 13,
                      }}
                    >
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 2 }}>
                        <strong>{s.speakerLabel}</strong> · {formatTimestampMs(s.timestampMs)}
                      </div>
                      <div>{s.text}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!loading && tab === 'notes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <textarea
                className="vmn-input"
                rows={8}
                placeholder="Write meeting notes, decisions, or follow-up items..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="vmn-btn vmn-btn-primary"
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  <Save size={14} /> {saving ? 'Saving...' : 'Save Notes'}
                </button>
              </div>
            </div>
          )}

          {!loading && tab === 'recording' && (
            <div style={{ display: 'grid', gap: 8 }}>
              {recordings.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  No recording audit entries for this call. Local recordings are stored on-device in the Recordings tab.
                </div>
              ) : (
                recordings.map((r) => (
                  <div
                    key={r._id || r.recordingId}
                    style={{ padding: 10, borderRadius: 10, background: 'var(--surface-alt)', fontSize: 13 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                      <FileText size={14} /> {r.mediaType} recording · {r.durationSeconds || 0}s
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Consent notified: {r.consentNotified ? 'Yes' : 'No'} · Status: {r.status}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

