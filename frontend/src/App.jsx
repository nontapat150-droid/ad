import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect } from 'react';
import AOS from 'aos';
import 'aos/dist/aos.css';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BrandingProvider } from './context/BrandingContext';
import Login from './pages/Login';
import UnifiedDashboard from './pages/UnifiedDashboard';
import InventoryDashboardPage from './pages/InventoryDashboardPage';
import TechBagPage from './pages/TechBagPage';
import CustomersPage from './pages/CustomersPage';
import UserManagementPage from './pages/UserManagementPage';

const ADMIN_ROLES = ['super_admin', 'admin'];

// ── Protected Route ─────────────────────────────────────────
function ProtectedRoute({ children, allowedRoles = [] }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div style={{
        display: 'flex', height: '100dvh', alignItems: 'center',
        justifyContent: 'center', background: '#020617',
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
          <div style={{
            width: 48, height: 48, borderRadius: '50%',
            border: '3px solid rgba(59,130,246,0.3)', borderTopColor: '#3B82F6',
            animation: 'spin 0.8s linear infinite',
          }} />
          <span style={{ color: '#94A3B8', fontSize: 14 }}>Loading...</span>
        </div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const userRoles = user.roles || [user.role];
  if (allowedRoles.length > 0 && !userRoles.some((r) => allowedRoles.includes(r))) {
    return <Navigate to="/login" replace />;
  }

  return children;
}

function RootRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to="/dashboard" replace />;
}

// ── App Routes ────────────────────────────────────────────────
function AppRoutes() {
  useEffect(() => {
    AOS.init({
      duration: 700,
      easing: 'ease-out-cubic',
      once: true,
      mirror: false,
      offset: 40,
    });
  }, []);

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <UnifiedDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/inventory"
        element={
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <InventoryDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/bag"
        element={
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <TechBagPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/customers"
        element={
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <CustomersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/users"
        element={
          <ProtectedRoute allowedRoles={ADMIN_ROLES}>
            <UserManagementPage />
          </ProtectedRoute>
        }
      />

      {/* Default: redirect based on auth state */}
      <Route path="/" element={<RootRedirect />} />
      <Route path="*" element={<RootRedirect />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrandingProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </BrandingProvider>
    </AuthProvider>
  );
}
