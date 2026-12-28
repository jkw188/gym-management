// Tầng giao diện: chia sẻ thông tin người đang đăng nhập cho mọi trang (hook useAuth).
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { apiClient } from '../../api/client';
import type { AuthSnapshot } from './auth.types';

const AuthContext = createContext<AuthSnapshot | null>(null);

// Theo dõi trạng thái đăng nhập trong apiClient và chia sẻ cho mọi component bên trong.
export function AuthProvider({ children }: { children: ReactNode }) {
  const snapshot = useSyncExternalStore(
    apiClient.subscribe,
    apiClient.getSnapshot,
  );
  useEffect(() => {
    void apiClient.restore();
  }, []);
  return (
    <AuthContext.Provider value={snapshot}>{children}</AuthContext.Provider>
  );
}

// Lấy người đang đăng nhập và các hàm đăng nhập, đăng xuất. Chỉ dùng được bên trong AuthProvider.
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth requires AuthProvider");
  return {
    ...context,
    login: apiClient.login.bind(apiClient),
    logout: apiClient.logout.bind(apiClient),
    retry: () => apiClient.restore(),
  };
}
