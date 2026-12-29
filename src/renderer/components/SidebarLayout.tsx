import { useEffect, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Coffee,
  LayoutDashboard,
  LogOut,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuthStore } from '../store/authStore';

export type NavTab =
  | 'dashboard'
  | 'pos'
  | 'orders'
  | 'products'
  | 'inventory'
  | 'customers'
  | 'reports'
  | 'settings';

interface SidebarLayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  children: ReactNode;
}

export function SidebarLayout({
  activeTab,
  onSelectTab,
  children,
}: SidebarLayoutProps) {
  const { user, settings, logout } = useAuthStore();
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof LayoutDashboard;
    adminOnly?: boolean;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'pos', label: 'POS Billing', icon: ShoppingBag },
    { id: 'orders', label: 'Orders & KOT', icon: Receipt },
    { id: 'products', label: 'Menu & Recipes', icon: Coffee },
    { id: 'inventory', label: 'Inventory', icon: Package },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    {
      id: 'settings',
      label: 'Settings & Users',
      icon: Settings,
      adminOnly: true,
    },
  ];

  const visibleNav = navItems.filter(
    (item) => !item.adminOnly || user?.role === 'admin'
  );

  return (
    <div className="flex h-screen overflow-hidden bg-crema-50 text-espresso-950">
      <aside className="flex w-64 shrink-0 flex-col bg-espresso-950 text-crema-50">
        <div className="border-b border-espresso-800 px-5 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white">
              <Coffee className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-white">
                {settings?.cafeName ?? 'YTP Cafe POS'}
              </h1>
              <p className="text-xs text-crema-200/70">
                {settings?.gstEnabled ? 'GST Billing Active' : 'Non-GST Billing'}
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                  active
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-crema-100/80 hover:bg-espresso-900 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-espresso-800 p-4">
          <div
            className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
              isOnline
                ? 'bg-emerald-950/70 text-emerald-300'
                : 'bg-amber-950/70 text-amber-300'
            }`}
          >
            {isOnline ? (
              <>
                <Wifi className="h-3.5 w-3.5" />
                <span>Online (Local + Sync Ready)</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" />
                <span>Offline — Cash Billing Active</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-espresso-900 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">
                {user?.fullName}
              </p>
              <p className="text-[11px] uppercase tracking-wider text-amber-400">
                {user?.role === 'admin' ? 'Owner / Admin' : 'Staff'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              className="rounded-lg p-2 text-crema-200/80 hover:bg-espresso-800 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">{children}</main>
    </div>
  );
}
