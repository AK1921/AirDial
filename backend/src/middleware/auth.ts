import { NextFunction, Request, Response } from 'express';
import { Session } from '../models/Session';
import { User, UserRole } from '../models/User';
import { AccessTokenPayload, verifyAccessToken } from '../utils/crypto';

export interface AuthenticatedRequest extends Request {
  auth?: AccessTokenPayload;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = verifyAccessToken(token);
    const session = await Session.findOne({
      _id: payload.sessionId,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      res.status(401).json({ error: 'Session revoked or expired' });
      return;
    }

    const user = await User.findById(payload.sub).select('isSuspended role vmnId');
    if (!user || user.isSuspended) {
      res.status(403).json({ error: 'Account unavailable or suspended' });
      return;
    }

    req.auth = {
      ...payload,
      role: user.role,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.auth.role !== role) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

