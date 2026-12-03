import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Disc,
  Eye,
  EyeOff,
  Lock,
  MessageSquare,
  Phone,
  PhoneCall,
  Radio,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { apiRequest, getOrCreateDeviceId, setTokens } from '../services/api';
import { VmnUser } from '../types/vmn';
import { BlurText, ShinyText } from './motion/AnimatedText';
import { AuroraBackground } from './motion/AuroraBackground';
import { SpotlightCard } from './motion/SpotlightCard';

interface AuthScreenProps {
  onAuthenticated: (user: VmnUser) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login');
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [createdUser, setCreatedUser] = useState<VmnUser | null>(null);
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    const deviceId = getOrCreateDeviceId();

    try {
      if (mode === 'login') {
        const res = await apiRequest<{
          user: VmnUser;
          accessToken: string;
          refreshToken: string;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            identifier,
            password,
            deviceId,
            deviceName: navigator.userAgent.includes('Android') ? 'Android WebView' : 'Web Browser',
            platform: 'web',
          }),
        });
        setTokens(res.accessToken, res.refreshToken);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await apiRequest<{
          user: VmnUser;
          accessToken: string;
          refreshToken: string;
          recoveryCode: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            username,
            displayName,
            email: email || undefined,
            password,
            deviceId,
            deviceName: 'Web Browser',
            platform: 'web',
          }),
        });
        setTokens(res.accessToken, res.refreshToken);
        setIssuedRecoveryCode(res.recoveryCode);
        setCreatedUser(res.user);
        setInfo(`Your AirDial Identity is ready! Save your AirDial ID and Recovery Code below.`);
      } else {
        const res = await apiRequest<{ ok: boolean; recoveryCode: string }>('/api/auth/recover', {
          method: 'POST',
          body: JSON.stringify({
            identifier,
            recoveryCode,
            newPassword: password,
          }),
        });
        setIssuedRecoveryCode(res.recoveryCode);
        setInfo('Password reset! Save your new recovery code and sign in.');
        setMode('login');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="vmn-auth-shell">
      {/* Left Visual Calling Showcase */}
      <AuroraBackground className="vmn-auth-hero">
        <div className="vmn-auth-hero-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 22 }}>
            <div className="vmn-brand-badge" style={{ width: 44, height: 44, borderRadius: 12 }}>
              <PhoneCall size={22} />
            </div>
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.3px' }}>
                AirDial
              </div>
              <div style={{ fontSize: 13, opacity: 0.78 }}>
                Personal Dialer · WebRTC Calling · Offline Mesh
              </div>
            </div>
          </div>

          <h1
            style={{
              fontSize: 32,
              lineHeight: 1.18,
              margin: '0 0 14px',
              fontWeight: 800,
              letterSpacing: '-0.5px',
            }}
          >
            <BlurText text="Call & message anyone by" />{' '}
            <ShinyText text="AirDial ID" />{' '}
            <BlurText text="— zero phone number required." />
          </h1>
          <p style={{ margin: '0 0 24px', fontSize: 14, lineHeight: 1.6, opacity: 0.84 }}>
            Built on a strict ₹0 open-source stack: peer-to-peer WebRTC audio &amp; video, offline
            message queues, consent-based local recording, and native Android Bluetooth &amp; Wi-Fi
            Direct mesh.
          </p>

          {/* Interactive-looking Call UI Preview Card */}
          <div className="vmn-auth-preview-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #3b82f6, #22c55e)',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 800,
                    color: '#fff',
                  }}
                >
                  AR
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>Alex Rivera</div>
                  <div style={{ fontSize: 12, opacity: 0.75, fontFamily: 'monospace' }}>
                    AIR-4829-1034 · HD WebRTC
                  </div>
                </div>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'rgba(34, 197, 94, 0.2)',
                  color: '#4ade80',
                }}
              >
                ● Connected 04:18
              </span>
            </div>

            <div className="vmn-wave-row" aria-hidden="true">
              {[32, 58, 42, 82, 52, 92, 48, 76, 38, 86, 62, 44, 72, 50, 30, 64, 40].map((h, idx) => (
                <motion.span
                  key={idx}
                  className="vmn-wave-bar"
                  animate={{ height: [`${h * 0.55}%`, `${h}%`, `${h * 0.55}%`] }}
                  transition={{
                    duration: 1.4 + (idx % 4) * 0.25,
                    repeat: Infinity,
                    ease: 'easeInOut',
                    delay: idx * 0.06,
                  }}
                />
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <span className="vmn-preview-pill">
                  <Phone size={13} /> Audio
                </span>
                <span className="vmn-preview-pill">
                  <Video size={13} /> Video
                </span>
                <span className="vmn-preview-pill">
                  <Disc size={13} /> Local Rec
                </span>
              </div>
              <span style={{ fontSize: 11, opacity: 0.7 }}>ICE: Direct P2P</span>
            </div>
          </div>

          <div className="vmn-auth-features">
            <div className="vmn-auth-feat">
              <Lock size={15} color="#60a5fa" />
              <span>Argon2id &amp; Rotating Tokens</span>
            </div>
            <div className="vmn-auth-feat">
              <MessageSquare size={15} color="#4ade80" />
              <span>Unlimited 1:1 Offline-First Chats</span>
            </div>
            <div className="vmn-auth-feat">
              <Radio size={15} color="#fbbf24" />
              <span>Bluetooth &amp; Wi-Fi Direct Mesh</span>
            </div>
            <div className="vmn-auth-feat">
              <Disc size={15} color="#f87171" />
              <span>Auto-Record on Answer</span>
            </div>
          </div>
        </div>
      </AuroraBackground>

      {/* Right Auth Form Panel */}
      <div className="vmn-auth-panel">
        <SpotlightCard className="vmn-card" style={{ width: '100%', maxWidth: 420, padding: 28 }}>
          <h2 style={{ margin: '0 0 4px', fontSize: 22 }}>
            {createdUser
              ? 'Identity Created'
              : mode === 'login'
                ? 'Welcome back'
                : mode === 'register'
                  ? 'Create your AirDial ID'
                  : 'Recover Account'}
          </h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--text-muted)' }}>
            {createdUser
              ? 'Save your AirDial ID and recovery code before continuing.'
              : 'Sign in with your AirDial ID, username, or optional email.'}
          </p>

          {!createdUser && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 18 }}>
              {(['login', 'register', 'recover'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`vmn-btn ${mode === m ? 'vmn-btn-primary' : ''}`}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                  onClick={() => {
                    setMode(m);
                    setError('');
                    setInfo('');
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          {error && (
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: 'color-mix(in srgb, var(--danger) 14%, transparent)',
                color: 'var(--danger)',
                fontSize: 13,
                marginBottom: 12,
              }}
            >
              {error}
            </div>
          )}

          {info && (
            <div
              style={{
                padding: 14,
                borderRadius: 12,
                background: 'color-mix(in srgb, var(--success) 14%, transparent)',
                border: '1px solid color-mix(in srgb, var(--success) 35%, transparent)',
                color: 'var(--text)',
                fontSize: 13,
                marginBottom: 14,
              }}
            >
              <div style={{ fontWeight: 600, color: 'var(--success)', marginBottom: 8 }}>{info}</div>
              {createdUser && (
                <div style={{ fontFamily: 'monospace', fontSize: 14, marginBottom: 6 }}>
                  AirDial ID: <strong>{createdUser.vmnId}</strong>
                </div>
              )}
              {issuedRecoveryCode && (
                <div style={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>
                  Recovery Code: <strong>{issuedRecoveryCode}</strong>
                </div>
              )}
              {createdUser && (
                <button
                  type="button"
                  className="vmn-btn vmn-btn-success"
                  style={{ width: '100%', marginTop: 12 }}
                  onClick={() => onAuthenticated(createdUser)}
                >
                  Continue to AirDial
                </button>
              )}
            </div>
          )}

          {!createdUser && (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {mode !== 'register' && (
                <div>
                  <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    AirDial ID, Username, or Email
                  </label>
                  <input
                    className="vmn-input"
                    placeholder="AIR-XXXX-XXXX or username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    required
                  />
                </div>
              )}

              {mode === 'register' && (
                <>
                  <div>
                    <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>Username</label>
                    <input
                      className="vmn-input"
                      placeholder="e.g. alex_mesh"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>Display Name</label>
                    <input
                      className="vmn-input"
                      placeholder="e.g. Alex Rivera"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Email (Optional — no phone number needed)
                    </label>
                    <input
                      className="vmn-input"
                      type="email"
                      placeholder="optional@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </>
              )}

              {mode === 'recover' && (
                <div>
                  <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>Recovery Code</label>
                  <input
                    className="vmn-input"
                    placeholder="24-character recovery code"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    required
                  />
                </div>
              )}

              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {mode === 'recover' ? 'New Password' : 'Password'}
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    className="vmn-input"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Minimum 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={mode === 'login' ? 1 : 8}
                    style={{ paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    style={{
                      position: 'absolute',
                      right: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      color: 'var(--text-muted)',
                    }}
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button className="vmn-btn vmn-btn-primary" type="submit" disabled={loading}>
                <ShieldCheck size={16} />
                {loading
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create AirDial Identity'
                      : 'Reset Password'}
              </button>
            </form>
          )}
        </SpotlightCard>
      </div>
    </div>
  );
};
