import React, { useState } from 'react';
import { Eye, EyeOff, PhoneCall, ShieldCheck, AudioLines, Video, MessageSquare } from 'lucide-react';
import { apiRequest, getOrCreateDeviceId, setTokens } from '../services/api';
import { VmnUser } from '../types/vmn';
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
        setRecoveryCode('');
        setShowPassword(false);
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
    <main className="vmn-auth-shell">
      <section className="vmn-auth-hero">
        <header className="vmn-wordmark"><i className="vmn-brand-badge"><PhoneCall /></i>AirDial</header>
        <h1>Your calls.<br />Your <em>AirDial ID.</em></h1>
        <p>Make voice and video calls, send messages and meet in rooms. All without sharing your phone number.</p>
        <figure className="vmn-auth-preview-card">
          <figcaption><AudioLines size={18} /> Voice call preview <time>04:18</time></figcaption>
          <section className="vmn-caller">
            <b aria-hidden="true">AR</b>
            <strong>Alex Rivera<small>AIR-4829-1034</small></strong>
          </section>
          <svg viewBox="0 0 360 64" aria-hidden="true">
            {Array.from({ length: 60 }, (_, i) => {
              const amplitude = 3 + 25 * Math.abs(Math.sin(i * 0.23) * Math.cos(i * 1.8) * Math.sin(i * Math.PI / 59));
              return <line key={i} x1={3 + i * 6} x2={3 + i * 6} y1={32 - amplitude} y2={32 + amplitude} />;
            })}
          </svg>
        </figure>
        <footer><PhoneCall size={16} /> Voice <Video size={17} /> Video <MessageSquare size={16} /> Chat</footer>
      </section>
      <section className="vmn-auth-panel">
        <article className="vmn-card">
          <header className="vmn-wordmark"><i className="vmn-brand-badge"><PhoneCall /></i>AirDial</header>
          <h2>
            {createdUser
              ? 'Identity Created'
              : mode === 'login'
                ? 'Welcome back'
               : mode === 'register'
                  ? 'Create your AirDial ID'
                  : 'Recover Account'}
          </h2>
          <p>
            {createdUser
              ? 'Save your AirDial ID and recovery code before continuing.'
              : mode === 'login'
                ? 'Sign in to access your calls and messages.'
                : mode === 'register'
                  ? 'Choose a username and password to get your ID.'
                  : 'Use your saved recovery code to set a new password.'}
          </p>

          {!createdUser && (
            <nav className="vmn-auth-modes" aria-label="Account access">
              {(['login', 'register', 'recover'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  disabled={loading}
                  onClick={() => {
                    if (mode !== m) {
                      setPassword('');
                      setShowPassword(false);
                      setRecoveryCode('');
                    }
                    setMode(m);
                    setError('');
                    setInfo('');
                  }}
                >
                  {m === 'login' ? 'Sign in' : m === 'register' ? 'Register' : 'Recover'}
                </button>
              ))}
            </nav>
          )}

          {error && (
            <div role="alert"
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
            <form onSubmit={handleSubmit}>
              {mode !== 'register' && (
                <div>
                  <label htmlFor="identifier">
                    AirDial ID, Username, or Email
                  </label>
                  <input id="identifier" autoComplete="username" className="vmn-input"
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
                    <label htmlFor="username">Username</label>
                    <input id="username" className="vmn-input"
                      placeholder="e.g. alex_mesh"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="displayName">Display Name</label>
                    <input id="displayName" className="vmn-input"
                      placeholder="e.g. Alex Rivera"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="email">
                      Email (optional)
                    </label>
                    <input id="email" className="vmn-input"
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
                  <label htmlFor="recoveryCode">Recovery Code</label>
                  <input id="recoveryCode" className="vmn-input"
                    placeholder="Enter your recovery code"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    required
                  />
                </div>
              )}

              <div>
                <label htmlFor="password">
                  {mode === 'recover' ? 'New Password' : 'Password'}
                </label>
                <div style={{ position: 'relative' }}>
                  <input id="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className="vmn-input"
                    type={showPassword ? 'text' : 'password'}
                    placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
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
        </article>
      </section>
    </main>
  );
};
