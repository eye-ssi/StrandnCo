import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { CartProvider } from '@/context/CartContext';
import { AuthProvider } from '@/context/AuthContext';
import { CustomerAuthProvider } from '@/context/CustomerAuthContext';
import { ProtectedRoute } from '@/components/admin/ProtectedRoute';
import { CustomerProtectedRoute } from '@/components/CustomerProtectedRoute';
import { ScrollToTop } from '@/components/ScrollToTop';
import { TermsBubble } from '@/components/TermsBubble';
import { CookieBanner } from '@/components/CookieBanner';
import { syncProductsFromSupabase } from '@/lib/productService';

// Customer-facing pages
const UserLogin = lazy(() => import('@/pages/UserLogin').then(module => ({ default: module.UserLogin })));
const UserRegister = lazy(() => import('@/pages/UserRegister').then(module => ({ default: module.UserRegister })));
const ResetPassword = lazy(() => import('@/pages/ResetPassword').then(module => ({ default: module.ResetPassword })));
const ShopHome = lazy(() => import('@/pages/ShopHome').then(module => ({ default: module.ShopHome })));
const LandingPage = lazy(() => import('@/pages/LandingPage').then(module => ({ default: module.LandingPage })));
const ProductDetails = lazy(() => import('@/pages/ProductDetails').then(module => ({ default: module.ProductDetails })));
const Cart = lazy(() => import('@/pages/Cart').then(module => ({ default: module.Cart })));
const Checkout = lazy(() => import('@/pages/Checkout').then(module => ({ default: module.Checkout })));
const PaymentSimulate = lazy(() => import('@/pages/PaymentSimulate').then(module => ({ default: module.PaymentSimulate })));
const PaymentSuccess = lazy(() => import('@/pages/PaymentSuccess').then(module => ({ default: module.PaymentSuccess })));
const PaymentFailed = lazy(() => import('@/pages/PaymentFailed').then(module => ({ default: module.PaymentFailed })));
const MyOrders = lazy(() => import('@/pages/MyOrders').then(module => ({ default: module.MyOrders })));

// Admin pages
const Dashboard = lazy(() => import('@/pages/admin/Dashboard').then(module => ({ default: module.Dashboard })));
const ProductManagement = lazy(() => import('@/pages/admin/ProductManagement').then(module => ({ default: module.ProductManagement })));
const AddEditProduct = lazy(() => import('@/pages/admin/AddEditProduct').then(module => ({ default: module.AddEditProduct })));
const InventoryManagement = lazy(() => import('@/pages/admin/InventoryManagement').then(module => ({ default: module.InventoryManagement })));
const TransactionManagement = lazy(() => import('@/pages/admin/TransactionManagement').then(module => ({ default: module.TransactionManagement })));
const IncomingOrders = lazy(() => import('@/pages/admin/IncomingOrders').then(module => ({ default: module.IncomingOrders })));
const CustomerManagement = lazy(() => import('@/pages/admin/CustomerManagement').then(module => ({ default: module.CustomerManagement })));
const Reports = lazy(() => import('@/pages/admin/Reports').then(module => ({ default: module.Reports })));
const UserManagement = lazy(() => import('@/pages/admin/UserManagement').then(module => ({ default: module.UserManagement })));
const ProfileSettings = lazy(() => import('@/pages/admin/ProfileSettings').then(module => ({ default: module.ProfileSettings })));
const LogoutConfirmation = lazy(() => import('@/pages/admin/LogoutConfirmation').then(module => ({ default: module.LogoutConfirmation })));
const Sales = lazy(() => import('@/pages/admin/Sales').then(module => ({ default: module.Sales })));
const CustomerFeedback = lazy(() => import('@/pages/admin/CustomerFeedback').then(module => ({ default: module.CustomerFeedback })));
const Activity = lazy(() => import('@/pages/admin/Activity').then(module => ({ default: module.Activity })));
const StoreSettings = lazy(() => import('@/pages/admin/StoreSettings').then(module => ({ default: module.StoreSettings })));

function AdminRoutes() {
  return (
    <ProtectedRoute>
      <Routes>
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="products" element={<ProductManagement />} />
        <Route
          path="products/new"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <AddEditProduct />
            </ProtectedRoute>
          }
        />
        <Route
          path="products/:id/edit"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <AddEditProduct />
            </ProtectedRoute>
          }
        />
        <Route path="sales" element={<Sales />} />
        <Route path="incoming-orders" element={<IncomingOrders />} />
        <Route path="inventory" element={<InventoryManagement />} />
        <Route path="transactions" element={<TransactionManagement />} />
        <Route
          path="customers"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <CustomerManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="feedback"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <CustomerFeedback />
            </ProtectedRoute>
          }
        />
        <Route
          path="reports"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <Reports />
            </ProtectedRoute>
          }
        />
        <Route
          path="users"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <UserManagement />
            </ProtectedRoute>
          }
        />
        <Route
          path="activity"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <Activity />
            </ProtectedRoute>
          }
        />
        <Route
          path="store-settings"
          element={
            <ProtectedRoute allowedRoles={['owner']}>
              <StoreSettings />
            </ProtectedRoute>
          }
        />
        <Route path="settings" element={<ProfileSettings />} />
        <Route path="logout" element={<LogoutConfirmation />} />
        <Route path="*" element={<Navigate to="dashboard" replace />} />
      </Routes>
    </ProtectedRoute>
  );
}

function PageContent() {
  const { pathname } = useLocation();
  const isAdminRoute = pathname.startsWith('/admin');
  return (
    <Suspense key={pathname} fallback={
      <div role="status" className="min-h-screen bg-[#FAF7F2] px-4 py-10">
        <div className="mx-auto max-w-5xl space-y-5 animate-pulse">
          <span className="sr-only">Loading page</span>
          <div aria-hidden="true" className="h-8 w-1/3 rounded-xl bg-[#EFE9E1]" />
          <div aria-hidden="true" className="h-4 w-2/3 rounded-xl bg-[#EFE9E1]" />
          <div aria-hidden="true" className="grid grid-cols-2 gap-5 md:grid-cols-4 pt-2">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-44 rounded-2xl bg-[#EFE9E1]" />
            ))}
          </div>
        </div>
      </div>
    }>
      <div className="page-enter">
        <Routes>
          {/* ── Customer storefront ── */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/shop" element={<ShopHome />} />
          <Route path="/login" element={<UserLogin />} />
          <Route path="/register" element={<UserRegister />} />
          <Route path="/forgot-password" element={<ResetPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/product/:id" element={<ProductDetails />} />
          <Route
            path="/cart"
            element={
              <CustomerProtectedRoute>
                <Cart />
              </CustomerProtectedRoute>
            }
          />
          <Route
            path="/checkout"
            element={
              <CustomerProtectedRoute>
                <Checkout />
              </CustomerProtectedRoute>
            }
          />
          <Route path="/payment/simulate" element={<PaymentSimulate />} />
          <Route path="/payment/success" element={<PaymentSuccess />} />
          <Route path="/payment/failed" element={<PaymentFailed />} />
          <Route
            path="/orders"
            element={
              <CustomerProtectedRoute>
                <MyOrders />
              </CustomerProtectedRoute>
            }
          />

          {/* ── Legacy admin login redirect ── */}
          <Route path="/admin-login" element={<Navigate to="/login" replace />} />

          {/* ── Admin (protected) ── */}
          <Route path="/admin/*" element={<AdminRoutes />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {!isAdminRoute && (
          <>
            <TermsBubble />
            <CookieBanner />
          </>
        )}
      </div>
    </Suspense>
  );
}

export default function App() {
  useEffect(() => {
    void syncProductsFromSupabase();
  }, []);

  return (
    <BrowserRouter>
      <ScrollToTop />
      <AuthProvider>
        <CustomerAuthProvider>
          <CartProvider>
            <PageContent />
          </CartProvider>
        </CustomerAuthProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
