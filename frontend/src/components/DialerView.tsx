import React, { useEffect, useState } from 'react';
import { Delete, Phone, Video, MessageSquare, Search, X } from 'lucide-react';
import { apiRequest } from '../services/api';
import { playDialTone } from '../services/ringtone';
import { CallRecordItem, ContactItem } from '../types/vmn';

interface LookupUser {
  vmnId: string;
  username: string;
  displayName: string;
  availabilityStatus: string;
}

interface DialerViewProps {
  contacts: ContactItem[];
  recentCalls: CallRecordItem[];
  onStartCall: (targetVmnId: string, type: 'audio' | 'video') => void;
  onOpenChat: (targetVmnId: string) => void;
}

const KEYS = [
  { d: '1', sub: '' },
  { d: '2', sub: 'ABC' },
  { d: '3', sub: 'DEF' },
  { d: '4', sub: 'GHI' },
  { d: '5', sub: 'JKL' },
  { d: '6', sub: 'MNO' },
  { d: '7', sub: 'PQRS' },
  { d: '8', sub: 'TUV' },
  { d: '9', sub: 'WXYZ' },
  { d: '-', sub: 'ID' },
  { d: '0', sub: '+' },
  { d: 'AIR-', sub: 'PREFIX' },
];

export const DialerView: React.FC<DialerViewProps> = ({
  contacts,
  recentCalls,
  onStartCall,
  onOpenChat,
}) => {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<LookupUser[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ results: LookupUser[] }>(
          `/api/users/lookup?q=${encodeURIComponent(trimmed)}`
        );
        setSuggestions(res.results);
      } catch {
        setSuggestions([]);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  const resolvedTarget =
    suggestions[0]?.vmnId ||
    (query.trim().toUpperCase().startsWith('AIR-') || query.trim().toUpperCase().startsWith('VMN-')
      ? query.trim().toUpperCase()
      : '');

  return (
    <div className="vmn-grid-2">
      <div className="vmn-card">
        <h2 style={{ marginTop: 0, fontSize: 17 }}>AirDial Phone Dialer</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <input
              className="vmn-input"
              placeholder="Enter AIR-XXXX-XXXX, username, or name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (/^[0-9\-\*#]$/.test(e.key)) {
                  playDialTone(e.key, false);
                }
              }}
            />
          </div>
          {query && (
            <button
              type="button"
              className="vmn-btn"
              title="Clear"
              onClick={() => setQuery('')}
            >
              <X size={16} />
            </button>
          )}
          <button
            type="button"
            className="vmn-btn"
            title="Backspace"
            onClick={() => {
              playDialTone('#', false);
              setQuery((q) => q.slice(0, -1));
            }}
          >
            <Delete size={16} />
          </button>
        </div>

        <div className="vmn-keypad">
          {KEYS.map((k) => (
            <button
              key={k.d}
              type="button"
              className="vmn-key"
              onClick={() => {
                playDialTone(k.d);
                setQuery((prev) =>
                  k.d === 'AIR-' && !prev.startsWith('AIR-') && !prev.startsWith('VMN-')
                    ? `AIR-${prev}`
                    : prev + k.d
                );
              }}
            >
              {k.d}
              {k.sub && <span>{k.sub}</span>}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="vmn-btn vmn-btn-success"
            disabled={!resolvedTarget}
            onClick={() => resolvedTarget && onStartCall(resolvedTarget, 'audio')}
          >
            <Phone size={16} /> Audio Call
          </button>
          <button
            type="button"
            className="vmn-btn vmn-btn-primary"
            disabled={!resolvedTarget}
            onClick={() => resolvedTarget && onStartCall(resolvedTarget, 'video')}
          >
            <Video size={16} /> Video Call
          </button>
          <button
            type="button"
            className="vmn-btn"
            disabled={!resolvedTarget}
            onClick={() => resolvedTarget && onOpenChat(resolvedTarget)}
          >
            <MessageSquare size={16} /> Message
          </button>
        </div>
      </div>

      <div className="vmn-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Search size={15} /> Directory Suggestions
          </h3>
          {suggestions.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              Type at least 2 characters to search AirDial users by AirDial ID, username, or display name.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {suggestions.map((u) => (
                <div
                  key={u.vmnId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 10,
                    borderRadius: 10,
                    background: 'var(--surface-alt)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{u.displayName}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      @{u.username} · {u.vmnId} · {u.availabilityStatus}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-success"
                      onClick={() => onStartCall(u.vmnId, 'audio')}
                    >
                      <Phone size={14} />
                    </button>
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      onClick={() => onStartCall(u.vmnId, 'video')}
                    >
                      <Video size={14} />
                    </button>
                    <button
                      type="button"
                      className="vmn-btn"
                      onClick={() => onOpenChat(u.vmnId)}
                    >
                      <MessageSquare size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>Quick Contacts &amp; Recent</h3>
          {contacts.filter((c) => c.status === 'accepted').length === 0 && recentCalls.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              No recent calls or accepted contacts yet.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {contacts
                .filter((c) => c.status === 'accepted' && c.peer)
                .slice(0, 5)
                .map((c) => (
                  <div
                    key={c.contactVmnId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--surface-alt)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        {c.nickname || c.peer?.displayName}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {c.contactVmnId}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="vmn-btn"
                        onClick={() => onStartCall(c.contactVmnId, 'audio')}
                      >
                        <Phone size={14} />
                      </button>
                      <button
                        type="button"
                        className="vmn-btn"
                        onClick={() => onStartCall(c.contactVmnId, 'video')}
                      >
                        <Video size={14} />
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

