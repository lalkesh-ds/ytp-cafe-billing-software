import type { NextFunction, Request, Response } from 'express';
import type { SqliteDatabase } from '../db/connection';
import type { UserRecord, UserRole } from '../../shared/types';
import { validateSessionToken } from '../services/authService';

export interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
  authToken?: string;
}

export function createAuthMiddleware(db: SqliteDatabase) {
  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    const user = validateSessionToken(db, token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    req.authUser = user;
    req.authToken = token;
    next();
  };
}

export function requireRole(...roles: UserRole[]) {
  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Insufficient permissions for this action',
      });
      return;
    }
    next();
  };
}
