import { create } from 'zustand';
import type { CafeSettings, UserRecord } from '../../shared/types';
import { apiRequest } from '../lib/api';

const TOKEN_STORAGE_KEY = 'ytp_cafe_session_token';

interface AuthState {
  token: string | null;
  user: UserRecord | null;
  settings: CafeSettings | null;
  isRestoring: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
  refreshSettings: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  token: sessionStorage.getItem(TOKEN_STORAGE_KEY),
  user: null,
  settings: null,
  isRestoring: true,

  login: async (username: string, password: string) => {
    const res = await apiRequest<{
      token: string;
      expiresAt: string;
      user: UserRecord;
    }>('/api/auth/login', {
      method: 'POST',
      body: { username, password },
    });

    sessionStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    set({ token: res.token, user: res.user });
    await get().refreshSettings();
  },

  logout: async () => {
    const token = get().token;
    if (token) {
      await apiRequest('/api/auth/logout', {
        method: 'POST',
        token,
      }).catch(() => undefined);
    }
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    set({ token: null, user: null, settings: null });
  },

  restoreSession: async () => {
    const token = get().token;
    if (!token) {
      set({ isRestoring: false, user: null });
      return;
    }

    try {
      const me = await apiRequest<{ user: UserRecord }>('/api/auth/me', {
        token,
      });
      set({ user: me.user });
      await get().refreshSettings();
    } catch {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      set({ token: null, user: null, settings: null });
    } finally {
      set({ isRestoring: false });
    }
  },

  refreshSettings: async () => {
    const token = get().token;
    if (!token) return;
    const settings = await apiRequest<CafeSettings>('/api/settings', { token });
    set({ settings });
  },
}));
