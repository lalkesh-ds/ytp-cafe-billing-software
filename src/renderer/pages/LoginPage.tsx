import { useState, type FormEvent } from 'react';
import { Coffee, Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
import { useAuthStore } from '../store/authStore';

export function LoginPage() {
  const login = useAuthStore((s) => s.login);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(username, password);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to sign in. Try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-espresso-950 via-espresso-900 to-[#1f130d] p-6">
      {/* Subtle warm ambient glow */}
      <div className="pointer-events-none absolute -top-24 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-amber-600/15 blur-3xl" />

      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-amber-500/20 bg-white shadow-2xl">
        {/* Top warm accent bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-amber-600 to-espresso-800" />

        <div className="p-8 sm:p-9">
          <div className="mb-7 flex flex-col items-center text-center">
            <div className="mb-3.5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white shadow-lg shadow-amber-700/25">
              <Coffee className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-espresso-950">
              YTP Cafe POS
            </h1>
            <p className="mt-1 text-sm text-espresso-700/85">
              Counter Billing, Kitchen KOT & Inventory System
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-espresso-800"
              >
                Username
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso-700/60" />
                <input
                  id="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  autoFocus
                  className="w-full rounded-xl border border-crema-200 bg-crema-50/70 py-3 pl-10 pr-4 text-sm text-espresso-950 outline-none transition focus:border-amber-600 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  placeholder="Enter username"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-espresso-800"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-espresso-700/60" />
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-xl border border-crema-200 bg-crema-50/70 py-3 pl-10 pr-11 text-sm text-espresso-950 outline-none transition focus:border-amber-600 focus:bg-white focus:ring-2 focus:ring-amber-100"
                  placeholder="Enter password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  title={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-espresso-700/70 hover:bg-crema-200/70 hover:text-espresso-950"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-1 w-full rounded-xl bg-gradient-to-r from-amber-600 to-amber-700 py-3.5 text-sm font-bold text-white shadow-md shadow-amber-700/20 transition hover:from-amber-700 hover:to-amber-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? 'Signing in...' : 'Sign In to Counter'}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-crema-100 pt-4 text-xs text-espresso-700/75">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
            <span>Authorized Cafe Staff & Owner Access</span>
          </div>
        </div>
      </div>
    </div>
  );
}
