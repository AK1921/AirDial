import React, { useEffect, useRef, useState } from 'react';
import { Camera, Copy, Link2, QrCode, Search, UserPlus, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import { FeatureFlags } from '../services/featureFlags';

export interface PublicUserResult {
  vmnId: string;
  username: string;
  displayName: string;
  profileImage?: string;
}

interface UserSearchPanelProps {
  currentUsername: string;
  flags: FeatureFlags;
  onContactAdded: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const UserSearchPanel: React.FC<UserSearchPanelProps> = ({
  currentUsername,
  flags,
  onContactAdded,
  onToast,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicUserResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualScanInput, setManualScanInput] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    const trimmed = query.trim().toLowerCase();
    if (!flags.userSearch || trimmed.length < 2) {
      setResults([]);
      setSearchError(null);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await apiRequest<{ users: PublicUserResult[] }>(
          `/api/users/search?q=${encodeURIComponent(trimmed)}`
        );
        setResults(res.users || []);
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Search failed');
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [query, flags.userSearch]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleAddContact = async (target: string) => {
    try {
      await apiRequest('/api/contacts/request', {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      onToast(`Contact request sent to @${target}`);
      await onContactAdded();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send contact request');
    }
  };

  const handleCreateInvite = async () => {
    setCreatingInvite(true);
    try {
      const res = await apiRequest<{ token: string; expiresAt: string }>('/api/invites', {
        method: 'POST',
        body: JSON.stringify({ singleUse: false, expiresInDays: 7 }),
      });
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const url = `${origin}/u/${encodeURIComponent(currentUsername)}?t=${encodeURIComponent(res.token)}`;
      setInviteUrl(url);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create invite link');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleResolveInviteInput = async (raw: string) => {
    try {
      let token = raw.trim();
      let username = '';
      if (token.includes('://') || token.includes('/u/')) {
        const parsed = new URL(token.startsWith('http') ? token : `https://vmn.local${token}`);
        token = parsed.searchParams.get('t') || '';
        const parts = parsed.pathname.split('/u/');
        username = parts[1]?.split('/')[0] || '';
      }
      if (token) {
        const res = await apiRequest<{ profile: PublicUserResult }>(`/api/invites/${encodeURIComponent(token)}`);
        await handleAddContact(res.profile.username);
        setScannerOpen(false);
        return;
      }
      if (username) {
        await handleAddContact(username);
        setScannerOpen(false);
        return;
      }
      onToast('Invalid invite link or token');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invite resolution failed');
    }
  };

  const startCameraScan = async () => {
    setScannerOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      const BarcodeDetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
        };
      }).BarcodeDetector;
      if (BarcodeDetectorCtor && videoRef.current) {
        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
        const interval = setInterval(async () => {
          if (!videoRef.current || !streamRef.current) {
            clearInterval(interval);
            return;
          }
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes[0]?.rawValue) {
              clearInterval(interval);
              streamRef.current?.getTracks().forEach((t) => t.stop());
              await handleResolveInviteInput(codes[0].rawValue);
            }
          } catch {
            // Continue scanning
          }
        }, 500);
      }
    } catch {
      // Camera permission denied or unavailable; user can paste invite link manually
    }
  };

  if (!flags.userSearch && !flags.qrInvite) {
    return null;
  }

  return (
    <div className="vmn-card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Search size={16} /> Find People &amp; Share Invite
        </h3>
        {flags.qrInvite && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="vmn-btn vmn-btn-ghost"
              disabled={creatingInvite}
              onClick={handleCreateInvite}
            >
              <QrCode size={15} /> {creatingInvite ? 'Generating...' : 'My Invite Link'}
            </button>
            <button type="button" className="vmn-btn vmn-btn-ghost" onClick={startCameraScan}>
              <Camera size={15} /> Scan / Paste Invite
            </button>
          </div>
        )}
      </div>

      {flags.userSearch && (
        <div style={{ marginTop: 10 }}>
          <input
            type="text"
            className="vmn-input"
            placeholder="Search by username or name (min 2 characters)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {searching && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>Searching...</div>}
          {searchError && <div style={{ fontSize: 12, color: '#ef4444', marginTop: 6 }}>{searchError}</div>}
          {!searching && query.trim().length >= 2 && results.length === 0 && !searchError && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
              No matching users found.
            </div>
          )}
          {results.map((u) => (
            <div
              key={u.vmnId}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '8px 0',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div>
                <strong>{u.displayName}</strong>{' '}
                <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>@{u.username}</span>
              </div>
              <button
                type="button"
                className="vmn-btn vmn-btn-primary"
                onClick={() => handleAddContact(u.username)}
              >
                <UserPlus size={14} /> Add Contact
              </button>
            </div>
          ))}
        </div>
      )}

      {inviteUrl && (
        <div
          style={{
            marginTop: 10,
            padding: 10,
            borderRadius: 8,
            background: 'rgba(99,102,241,0.1)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, wordBreak: 'break-all' }}>
            <Link2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            {inviteUrl}
          </span>
          <button
            type="button"
            className="vmn-btn vmn-btn-ghost"
            onClick={() => {
              navigator.clipboard?.writeText(inviteUrl);
              onToast('Invite link copied');
            }}
          >
            <Copy size={14} /> Copy
          </button>
        </div>
      )}

      {scannerOpen && (
        <div style={{ marginTop: 12, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>Scan QR or Paste Invite Link</strong>
            <button
              type="button"
              className="vmn-btn vmn-btn-ghost"
              onClick={() => {
                streamRef.current?.getTracks().forEach((t) => t.stop());
                setScannerOpen(false);
              }}
            >
              <X size={14} />
            </button>
          </div>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{ width: '100%', maxHeight: 180, borderRadius: 6, background: '#000', marginBottom: 8 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="vmn-input"
              placeholder="Paste invite URL or token..."
              value={manualScanInput}
              onChange={(e) => setManualScanInput(e.target.value)}
            />
            <button
              type="button"
              className="vmn-btn vmn-btn-primary"
              onClick={() => handleResolveInviteInput(manualScanInput)}
            >
              Connect
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

