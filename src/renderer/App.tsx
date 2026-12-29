import { useEffect, useState } from 'react';
import { useAuthStore } from './store/authStore';
import { SidebarLayout, type NavTab } from './components/SidebarLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { PosBillingPage } from './pages/PosBillingPage';
import { ProductsPage } from './pages/ProductsPage';
import { OrdersPage } from './pages/OrdersPage';
import { InventoryPage } from './pages/InventoryPage';
import { CustomersPage } from './pages/CustomersPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsUsersPage } from './pages/SettingsUsersPage';

export default function App() {
  const { user, isRestoring, restoreSession } = useAuthStore();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  if (isRestoring) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-crema-50 text-sm text-espresso-700">
        Starting YTP Cafe POS...
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardPage />;
      case 'settings':
        return user.role === 'admin' ? (
          <SettingsUsersPage />
        ) : (
          <DashboardPage />
        );
      case 'pos':
        return <PosBillingPage />;
      case 'orders':
        return <OrdersPage />;
      case 'products':
        return <ProductsPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'customers':
        return <CustomersPage />;
      case 'reports':
        return <ReportsPage />;
    }
  };

  return (
    <SidebarLayout activeTab={activeTab} onSelectTab={setActiveTab}>
      {renderContent()}
    </SidebarLayout>
  );
}
