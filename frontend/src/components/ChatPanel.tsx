import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  FileText,
  Forward,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  Smile,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { VoiceNoteRecorder } from '../services/voiceNoteRecorder';
import { ContactItem, MessageAttachment, MessageItem, MessageReplyTo } from '../types/vmn';

const STICKERS = [
  { id: 'wave', emoji: '👋', label: 'Hey!' },
  { id: 'thumbs', emoji: '👍', label: 'Sounds good' },
  { id: 'rocket', emoji: '🚀', label: 'Mesh Ready' },
  { id: 'party', emoji: '🎉', label: 'Awesome!' },
  { id: 'lock', emoji: '🔐', label: 'Encrypted' },
  { id: 'heart', emoji: '💜', label: 'Thanks' },
  { id: 'call', emoji: '📞', label: 'Call me' },
  { id: 'fire', emoji: '🔥', label: 'On fire' },
];

const QUICK_EMOJIS = ['😀', '😂', '🙏', '❤️', '🔥', '👍', '🎉', '✨', '👌', '😎'];

interface ChatPanelProps {
  myVmnId: string;
  conversations: any[];
  contacts: ContactItem[];
  activeChatPeer: string;
  peerTyping?: boolean;
  messages: MessageItem[];
  onSelectPeer: (vmnId: string) => void;
  onStartCall: (vmnId: string, type: 'audio' | 'video') => void;
  onTyping?: (isTyping: boolean) => void;
  onReact?: (messageId: string, emoji: string) => void;
  onEditMessage?: (messageId: string, newText: string) => void;
  onDeleteMessage?: (messageId: string) => void;
  onPinMessage?: (messageId: string, pinned: boolean) => void;
  onJoinMeetRoom?: (roomId: string, roomKey: string) => void;
  onSendMessage: (opts: {
    text: string;
    messageType?: MessageItem['messageType'];
    attachment?: MessageAttachment;
    replyTo?: MessageReplyTo;
    forwardedFrom?: string;
    targetPeerVmnId?: string;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  myVmnId,
  conversations,
  contacts,
  activeChatPeer,
  peerTyping = false,
  messages,
  onSelectPeer,
  onStartCall,
  onTyping,
  onReact,
  onEditMessage,
  onDeleteMessage,
  onPinMessage,
  onJoinMeetRoom,
  onSendMessage,
  onNotify,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [inChatSearch, setInChatSearch] = useState('');
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageReplyTo | null>(null);
  const [showStickers, setShowStickers] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<MessageItem | null>(null);
  const [forwardTarget, setForwardTarget] = useState('');
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecRef = useRef<VoiceNoteRecorder>(new VoiceNoteRecorder());
  const voiceTimerRef = useRef<number | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const toggleVoiceNote = async () => {
    if (!activeChatPeer) return;
    if (!recordingVoice) {
      try {
        await voiceRecRef.current.start();
        setRecordingVoice(true);
        setVoiceSeconds(0);
        voiceTimerRef.current = window.setInterval(() => {
          setVoiceSeconds((s) => s + 1);
        }, 1000);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Microphone unavailable');
      }
      return;
    }

    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    setRecordingVoice(false);
    try {
      const note = await voiceRecRef.current.stop();
      await onSendMessage({
        text: `🎤 Voice note (${note.durationSeconds}s)`,
        messageType: 'attachment',
        attachment: {
          fileName: `voice-note-${Date.now()}.webm`,
          mimeType: note.mimeType,
          sizeBytes: note.sizeBytes,
          dataUrl: note.dataUrl,
        },
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save voice note');
    }
  };

  const getPeerLabel = (vmnId: string): { title: string; subtitle: string; initials: string } => {
    const c = contacts.find((ct) => ct.contactVmnId === vmnId);
    const displayName = c?.nickname || c?.peer?.displayName;
    const username = c?.peer?.username;
    if (displayName) {
      return {
        title: displayName,
        subtitle: username ? `@${username} · ${vmnId}` : vmnId,
        initials: displayName.slice(0, 2).toUpperCase(),
      };
    }
    return {
      title: vmnId,
      subtitle: 'Direct message',
      initials: vmnId.slice(4, 6) || 'VM',
    };
  };

  const filteredConversations = conversations.filter((c) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    const label = getPeerLabel(c.peerVmnId);
    return (
      c.peerVmnId.toLowerCase().includes(q) ||
      label.title.toLowerCase().includes(q) ||
      label.subtitle.toLowerCase().includes(q)
    );
  });

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChatPeer || !draft.trim()) return;
    const text = draft.trim();
    const reply = replyTo || undefined;
    setDraft('');
    setReplyTo(null);
    await onSendMessage({ text, messageType: 'text', replyTo: reply });
  };

  const sendFileAttachment = (file: File) => {
    if (!activeChatPeer) return;
    if (file.size > 5 * 1024 * 1024) {
      onNotify('Attachment limit is 5 MB per file in chat (use P2P in-call transfer for larger files).');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      await onSendMessage({
        text: file.name,
        messageType: 'attachment',
        attachment: {
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataUrl,
        },
        replyTo: replyTo || undefined,
      });
      setReplyTo(null);
      onNotify(`Sent ${file.name}`);
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    sendFileAttachment(file);
  };

  const handleSendSticker = async (sticker: { emoji: string; label: string }) => {
    if (!activeChatPeer) return;
    setShowStickers(false);
    await onSendMessage({
      text: `${sticker.emoji} ${sticker.label}`,
      messageType: 'sticker',
      replyTo: replyTo || undefined,
    });
    setReplyTo(null);
  };

  const renderStatusTick = (status: MessageItem['status']) => {
    if (status === 'read') return <CheckCheck size={13} color="#38bdf8" />;
    if (status === 'delivered') return <CheckCheck size={13} />;
    if (status === 'sent') return <Check size={13} />;
    return <Clock size={12} />;
  };

  return (
    <div className={`vmn-chat-layout ${activeChatPeer ? 'has-peer' : 'no-peer'}`}>
      {/* Left Conversation List */}
      <div className="vmn-card vmn-chat-list">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Chats</h3>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Unlimited 1:1</span>
        </div>

        <div style={{ position: 'relative', marginBottom: 10 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 11,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
          />
          <input
            className="vmn-input"
            style={{ paddingLeft: 32 }}
            placeholder="Search or enter AIR-XXXX-XXXX"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => {
              const up = searchTerm.trim().toUpperCase();
              if (e.key === 'Enter' && (up.startsWith('AIR-') || up.startsWith('VMN-'))) {
                onSelectPeer(up);
              }
            }}
          />
        </div>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {(searchTerm.trim().toUpperCase().startsWith('AIR-') ||
            searchTerm.trim().toUpperCase().startsWith('VMN-')) && (
            <button
              type="button"
              className="vmn-nav-btn active"
              onClick={() => onSelectPeer(searchTerm.trim().toUpperCase())}
            >
              <MessageSquare size={15} />
              <span>Chat with {searchTerm.trim().toUpperCase()}</span>
            </button>
          )}

          {filteredConversations.map((c) => {
            const label = getPeerLabel(c.peerVmnId);
            return (
              <button
                key={c.conversationId}
                type="button"
                className={`vmn-nav-btn ${activeChatPeer === c.peerVmnId ? 'active' : ''}`}
                onClick={() => onSelectPeer(c.peerVmnId)}
              >
                <div className="vmn-avatar-sm">{label.initials}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{label.title}</div>
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--text-muted)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {c.lastMessage?.encryptedPayload || 'Open conversation'}
                  </div>
                </div>
                {c.unreadCount > 0 && <span className="vmn-badge">{c.unreadCount}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Active Chat Thread */}
      <div
        className="vmn-card vmn-chat-thread"
        onDragOver={(e) => {
          if (activeChatPeer) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!activeChatPeer) return;
          e.preventDefault();
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) sendFileAttachment(dropped);
        }}
      >
        <div className="vmn-chat-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {activeChatPeer && (
              <button
                type="button"
                className="vmn-btn vmn-mobile-only"
                style={{ padding: '6px 8px' }}
                onClick={() => onSelectPeer('')}
                title="Back to chats"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="vmn-avatar-sm">
              {activeChatPeer ? getPeerLabel(activeChatPeer).initials : 'VM'}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                {activeChatPeer ? getPeerLabel(activeChatPeer).title : 'Select a conversation'}
              </div>
              <div style={{ fontSize: 11, color: peerTyping ? 'var(--success)' : 'var(--text-muted)', fontWeight: peerTyping ? 600 : 400 }}>
                {peerTyping
                  ? 'Typing...'
                  : activeChatPeer
                    ? getPeerLabel(activeChatPeer).subtitle
                    : 'Enter an AirDial ID on the left'}
              </div>
            </div>
          </div>

          {activeChatPeer && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="vmn-btn"
                onClick={() => {
                  setShowInChatSearch((s) => !s);
                  if (showInChatSearch) setInChatSearch('');
                }}
                title="Search in conversation"
              >
                <Search size={15} />
              </button>
              <button
                type="button"
                className="vmn-btn"
                onClick={() => onStartCall(activeChatPeer, 'audio')}
                title="Audio Call"
              >
                <Phone size={15} />
              </button>
              <button
                type="button"
                className="vmn-btn vmn-btn-primary"
                onClick={() => onStartCall(activeChatPeer, 'video')}
                title="Video Call"
              >
                <Video size={15} />
              </button>
            </div>
          )}
        </div>

        {showInChatSearch && activeChatPeer && (
          <div style={{ padding: '8px 14px', borderBottom: '1px solid var(--border)', background: 'var(--surface-alt)' }}>
            <input
              className="vmn-input"
              placeholder="Search messages in this chat..."
              value={inChatSearch}
              onChange={(e) => setInChatSearch(e.target.value)}
            />
          </div>
        )}

        {messages.some((m) => m.pinned && !m.deletedForEveryone) && (
          <div
            style={{
              padding: '6px 14px',
              borderBottom: '1px solid var(--border)',
              background: 'rgba(99, 102, 241, 0.1)',
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Pin size={12} />
            <span style={{ fontWeight: 600 }}>Pinned:</span>
            <span style={{ opacity: 0.9, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {messages.filter((m) => m.pinned && !m.deletedForEveryone).slice(-1)[0]?.encryptedPayload}
            </span>
          </div>
        )}

        <div className="vmn-chat-messages">
          {messages
            .filter((m) =>
              !inChatSearch.trim()
                ? true
                : m.encryptedPayload.toLowerCase().includes(inChatSearch.toLowerCase())
            )
            .map((m) => {
            const mine = m.senderVmnId === myVmnId;
            const isImg = m.attachment?.mimeType?.startsWith('image/');
            const isAudio = m.attachment?.mimeType?.startsWith('audio/');
            const reactionCounts = (m.reactions || []).reduce<Record<string, number>>((acc, r) => {
              acc[r.emoji] = (acc[r.emoji] || 0) + 1;
              return acc;
            }, {});
            return (
              <div
                key={m.messageId}
                className={`vmn-bubble ${mine ? 'mine' : 'theirs'}`}
              >
                {m.forwardedFrom && (
                  <div style={{ fontSize: 10, opacity: 0.78, marginBottom: 4, fontStyle: 'italic' }}>
                    ↪ Forwarded
                  </div>
                )}

                {m.replyTo && (
                  <div className="vmn-reply-quote">
                    <div style={{ fontWeight: 700, fontSize: 10 }}>{m.replyTo.senderVmnId}</div>
                    <div style={{ fontSize: 11, opacity: 0.85 }}>{m.replyTo.preview}</div>
                  </div>
                )}

                {m.messageType === 'sticker' ? (
                  <div style={{ fontSize: 34, lineHeight: 1.2, padding: '4px 0' }}>
                    {m.encryptedPayload}
                  </div>
                ) : m.messageType === 'attachment' && m.attachment ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {isImg && (
                      <img
                        src={m.attachment.dataUrl}
                        alt={m.attachment.fileName}
                        style={{ maxWidth: 240, maxHeight: 220, borderRadius: 10, objectFit: 'cover' }}
                      />
                    )}
                    {isAudio && (
                      <audio controls src={m.attachment.dataUrl} style={{ maxWidth: 240, height: 36 }} />
                    )}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.2)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <FileText size={16} />
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              maxWidth: 170,
                            }}
                          >
                            {m.attachment.fileName}
                          </div>
                          <div style={{ fontSize: 10, opacity: 0.75 }}>
                            {(m.attachment.sizeBytes / 1024).toFixed(1)} KB
                          </div>
                        </div>
                      </div>
                      <a
                        href={m.attachment.dataUrl}
                        download={m.attachment.fileName}
                        className="vmn-btn"
                        style={{ padding: '5px 8px', fontSize: 11 }}
                        title="Download file"
                      >
                        <Download size={13} />
                      </a>
                    </div>
                  </div>
                ) : (
                  (() => {
                    const meetMatch = m.encryptedPayload.match(
                      /[?&]room=([A-Z0-9_-]+)(?:[^#\s]*)#key=([A-Za-z0-9_-]+)/i
                    );
                    if (meetMatch && onJoinMeetRoom) {
                      const [, roomId, roomKey] = meetMatch;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}>
                            <Video size={15} /> Encrypted Meet Invite ({roomId.toUpperCase()})
                          </div>
                          <div style={{ fontSize: 12, opacity: 0.85 }}>
                            Tap below to join live with video &amp; audio.
                          </div>
                          <button
                            type="button"
                            className="vmn-btn vmn-btn-primary"
                            style={{ padding: '7px 12px', fontSize: 12, alignSelf: 'flex-start' }}
                            onClick={() => onJoinMeetRoom(roomId.toUpperCase(), roomKey)}
                          >
                            <Video size={14} /> Join Meet Now
                          </button>
                        </div>
                      );
                    }
                    return (
                      <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {m.encryptedPayload}
                      </div>
                    );
                  })()
                )}

                {Object.keys(reactionCounts).length > 0 && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                    {Object.entries(reactionCounts).map(([emoji, count]) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => onReact?.(m.messageId, emoji)}
                        style={{
                          fontSize: 11,
                          padding: '1px 6px',
                          borderRadius: 999,
                          border: '1px solid rgba(255,255,255,0.2)',
                          background: 'rgba(0,0,0,0.25)',
                          cursor: 'pointer',
                        }}
                      >
                        {emoji} {count > 1 ? count : ''}
                      </button>
                    ))}
                  </div>
                )}

                <div className="vmn-bubble-meta">
                  <span>{new Date(m.clientCreatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  {mine && renderStatusTick(m.status)}
                  {onReact &&
                    ['👍', '❤️', '😂', '🔥'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="vmn-msg-action"
                        title={`React ${emoji}`}
                        onClick={() => onReact(m.messageId, emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                  <button
                    type="button"
                    className="vmn-msg-action"
                    title="Reply"
                    onClick={() =>
                      setReplyTo({
                        messageId: m.messageId,
                        senderVmnId: m.senderVmnId,
                        preview: m.encryptedPayload.slice(0, 60),
                      })
                    }
                  >
                    <Reply size={11} />
                  </button>
                  <button
                    type="button"
                    className="vmn-msg-action"
                    title="Forward"
                    onClick={() => setForwardMsg(m)}
                  >
                    <Forward size={11} />
                  </button>
                  {m.messageType === 'text' && !m.deletedForEveryone && (
                    <button
                      type="button"
                      className="vmn-msg-action"
                      title="Copy"
                      onClick={() => {
                        navigator.clipboard?.writeText(m.encryptedPayload);
                        onNotify('Copied message');
                      }}
                    >
                      <Copy size={11} />
                    </button>
                  )}
                  {mine && m.messageType === 'text' && !m.deletedForEveryone && onEditMessage && (
                    <button
                      type="button"
                      className="vmn-msg-action"
                      title="Edit"
                      onClick={() => {
                        setEditingMsgId(m.messageId);
                        setEditingDraft(m.encryptedPayload);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                  )}
                  {mine && !m.deletedForEveryone && onDeleteMessage && (
                    <button
                      type="button"
                      className="vmn-msg-action"
                      title="Delete for everyone"
                      onClick={() => onDeleteMessage(m.messageId)}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                  {!m.deletedForEveryone && onPinMessage && (
                    <button
                      type="button"
                      className="vmn-msg-action"
                      title={m.pinned ? 'Unpin' : 'Pin message'}
                      onClick={() => onPinMessage(m.messageId, !m.pinned)}
                    >
                      <Pin size={11} />
                    </button>
                  )}
                </div>
                {editingMsgId === m.messageId && onEditMessage && (
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <input
                      className="vmn-input"
                      value={editingDraft}
                      onChange={(e) => setEditingDraft(e.target.value)}
                      style={{ fontSize: 12, padding: '4px 8px' }}
                    />
                    <button
                      type="button"
                      className="vmn-btn vmn-btn-primary"
                      style={{ padding: '4px 8px', fontSize: 11 }}
                      onClick={() => {
                        if (editingDraft.trim()) {
                          onEditMessage(m.messageId, editingDraft.trim());
                        }
                        setEditingMsgId(null);
                      }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="vmn-btn"
                      style={{ padding: '4px 8px', fontSize: 11 }}
                      onClick={() => setEditingMsgId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
                {m.editedAt && !m.deletedForEveryone && (
                  <div style={{ fontSize: 10, opacity: 0.65, marginTop: 2 }}>(edited)</div>
                )}
              </div>
            );
          })}
        </div>

        {/* Sticker & Emoji Tray */}
        {showStickers && (
          <div className="vmn-sticker-tray">
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  className="vmn-btn"
                  style={{ padding: '4px 8px', fontSize: 16 }}
                  onClick={() => setDraft((d) => d + em)}
                >
                  {em}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {STICKERS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="vmn-btn"
                  style={{ padding: '6px 10px', fontSize: 13 }}
                  onClick={() => handleSendSticker(st)}
                >
                  <span style={{ fontSize: 18 }}>{st.emoji}</span> {st.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Reply Banner */}
        {replyTo && (
          <div className="vmn-reply-banner">
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--primary)' }}>
                Replying to {replyTo.senderVmnId}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{replyTo.preview}</div>
            </div>
            <button type="button" className="vmn-btn" style={{ padding: 4 }} onClick={() => setReplyTo(null)}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Composer */}
        <form onSubmit={handleSend} style={{ display: 'flex', gap: 8, paddingTop: 10, alignItems: 'center' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.txt,.zip,image/*,audio/*,video/*"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="vmn-btn"
            disabled={!activeChatPeer}
            onClick={() => fileInputRef.current?.click()}
            title="Attach PDF, Image, or Document (max 5 MB)"
          >
            <Paperclip size={16} />
          </button>
          <button
            type="button"
            className="vmn-btn"
            disabled={!activeChatPeer}
            onClick={() => setShowStickers((s) => !s)}
            title="Stickers & Emoji"
          >
            <Smile size={16} />
          </button>
          <input
            className="vmn-input"
            placeholder="Type a message..."
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (onTyping && activeChatPeer) {
                onTyping(true);
                if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                typingTimeoutRef.current = window.setTimeout(() => onTyping(false), 1800);
              }
            }}
            disabled={!activeChatPeer}
          />
          <button
            type="button"
            className={`vmn-btn ${recordingVoice ? 'vmn-btn-danger' : ''}`}
            disabled={!activeChatPeer}
            onClick={toggleVoiceNote}
            title={recordingVoice ? 'Stop & send voice note' : 'Record voice note'}
          >
            {recordingVoice ? <Square size={14} /> : <Mic size={16} />}
            {recordingVoice ? ` ${voiceSeconds}s` : ''}
          </button>
          <button type="submit" aria-label="Send message" className="vmn-btn vmn-btn-primary" disabled={!activeChatPeer}>
            <Send size={15} />
          </button>
        </form>
      </div>

      {/* Forward Modal */}
      {forwardMsg && (
        <div className="vmn-modal-backdrop" onClick={() => setForwardMsg(null)}>
          <div className="vmn-card" style={{ width: '100%', maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Forward Message</h3>
            <input
              className="vmn-input"
              placeholder="Enter target AIR-XXXX-XXXX"
              value={forwardTarget}
              onChange={(e) => setForwardTarget(e.target.value.toUpperCase())}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '10px 0', maxHeight: 160, overflowY: 'auto' }}>
              {contacts
                .filter((c) => c.status === 'accepted')
                .map((c) => (
                  <button
                    key={c.contactVmnId}
                    type="button"
                    className="vmn-nav-btn"
                    onClick={() => setForwardTarget(c.contactVmnId)}
                  >
                    {c.peer?.displayName || c.contactVmnId} ({c.contactVmnId})
                  </button>
                ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="vmn-btn" onClick={() => setForwardMsg(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="vmn-btn vmn-btn-primary"
                disabled={!forwardTarget.trim()}
                onClick={async () => {
                  await onSendMessage({
                    text: forwardMsg.encryptedPayload,
                    messageType: forwardMsg.messageType,
                    attachment: forwardMsg.attachment,
                    forwardedFrom: forwardMsg.senderVmnId,
                    targetPeerVmnId: forwardTarget.trim(),
                  });
                  onNotify(`Forwarded to ${forwardTarget.trim()}`);
                  setForwardMsg(null);
                  setForwardTarget('');
                }}
              >
                Send Forward
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

