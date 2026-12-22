import React, { createContext, useState, useEffect, useContext } from 'react';

// ─── Types ───────────────────────────────────────────────────────────────────

export type CustomerUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  password: string;
};

type CustomerAuthContextType = {
  customer: CustomerUser | null;
  login: (email: string, password: string, bypassPasswordCheck?: boolean) => boolean;
  loginFromRemoteProfile: (
    profile: { id?: string; name?: string; email: string; phone?: string },
    password?: string
  ) => CustomerUser;
  logout: () => void;
  register: (name: string, email: string, password: string, phone: string) => boolean;
  isAuthenticated: boolean;
};

// ─── Storage Keys ─────────────────────────────────────────────────────────────

const CUSTOMERS_KEY = 'strand_customers';
const CURRENT_KEY = 'strand_customer';

// ─── Demo Seed Data ───────────────────────────────────────────────────────────

const DEMO_CUSTOMERS: CustomerUser[] = [
  {
    id: 'demo-001',
    name: 'Jane Doe',
    email: 'jane@example.com',
    phone: '555-0101',
    password: 'jane123',
  },
  {
    id: 'demo-002',
    name: 'Alex Smith',
    email: 'alex@example.com',
    phone: '555-0202',
    password: 'alex123',
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const generateId = (): string =>
  `cust-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const loadCustomers = (): CustomerUser[] => {
  try {
    const stored = localStorage.getItem(CUSTOMERS_KEY);
    if (stored) {
      const parsed: CustomerUser[] = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fall through to empty list
  }
  localStorage.setItem(CUSTOMERS_KEY, JSON.stringify([]));
  return [];
};

const saveCustomers = (customers: CustomerUser[]): void => {
  localStorage.setItem(CUSTOMERS_KEY, JSON.stringify(customers));
};

const loadCurrentCustomer = (): CustomerUser | null => {
  try {
    const stored = localStorage.getItem(CURRENT_KEY);
    if (stored) return JSON.parse(stored) as CustomerUser;
  } catch {
    localStorage.removeItem(CURRENT_KEY);
  }
  return null;
};

// ─── Context ──────────────────────────────────────────────────────────────────

export const CustomerAuthContext = createContext<CustomerAuthContextType>({
  customer: null,
  login: () => false,
  loginFromRemoteProfile: (p) => ({
    id: p.id || '',
    name: p.name || '',
    email: p.email,
    phone: p.phone || '',
    password: '',
  }),
  logout: () => {},
  register: () => false,
  isAuthenticated: false,
});

// ─── Provider ────────────────────────────────────────────────────────────────

export const CustomerAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [customer, setCustomer] = useState<CustomerUser | null>(null);
  const [customers, setCustomers] = useState<CustomerUser[]>([]);

  // Rehydrate on mount
  useEffect(() => {
    const all = loadCustomers();
    setCustomers(all);

    const current = loadCurrentCustomer();
    if (current) {
      // Ensure the current customer still exists in the customer list
      const stillExists = all.find((c) => c.id === current.id);
      setCustomer(stillExists ?? null);
    }
  }, []);

  const login = (email: string, password: string, bypassPasswordCheck = false): boolean => {
    const found = customers.find(
      (c) =>
        c.email === email.trim().toLowerCase() &&
        (bypassPasswordCheck || c.password === password)
    );
    if (!found) return false;

    setCustomer(found);
    localStorage.setItem(CURRENT_KEY, JSON.stringify(found));
    return true;
  };

  const loginFromRemoteProfile = (
    profile: { id?: string; name?: string; email: string; phone?: string },
    password = ''
  ): CustomerUser => {
    const normalizedEmail = profile.email.trim().toLowerCase();
    const existing = customers.find((c) => c.email === normalizedEmail);
    const resolved: CustomerUser = {
      id: existing?.id || profile.id || generateId(),
      name: profile.name?.trim() || existing?.name || normalizedEmail.split('@')[0],
      email: normalizedEmail,
      phone: profile.phone?.trim() || existing?.phone || '',
      password: password || existing?.password || '',
    };

    const updated = existing
      ? customers.map((c) => (c.email === normalizedEmail ? resolved : c))
      : [...customers, resolved];
    setCustomers(updated);
    saveCustomers(updated);
    setCustomer(resolved);
    localStorage.setItem(CURRENT_KEY, JSON.stringify(resolved));
    return resolved;
  };

  const logout = (): void => {
    setCustomer(null);
    localStorage.removeItem(CURRENT_KEY);
  };

  const register = (
    name: string,
    email: string,
    password: string,
    phone: string
  ): boolean => {
    const normalizedEmail = email.trim().toLowerCase();

    // Check for duplicate email
    const duplicate = customers.find((c) => c.email === normalizedEmail);
    if (duplicate) return false;

    const newCustomer: CustomerUser = {
      id: generateId(),
      name: name.trim(),
      email: normalizedEmail,
      phone: phone.trim(),
      password,
    };

    const updated = [...customers, newCustomer];
    setCustomers(updated);
    saveCustomers(updated);

    setCustomer(newCustomer);
    localStorage.setItem(CURRENT_KEY, JSON.stringify(newCustomer));

    // Sync newly registered customer to Supabase so owner/admin Customers view sees it across devices
    if (typeof fetch === 'function') {
      void fetch('/api/customer-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          id: newCustomer.id,
          name: newCustomer.name,
          email: newCustomer.email,
          phone: newCustomer.phone,
        }),
      }).catch(() => {
        // Non-blocking fallback
      });
    }
    return true;
  };

  return (
    <CustomerAuthContext.Provider
      value={{
        customer,
        login,
        loginFromRemoteProfile,
        logout,
        register,
        isAuthenticated: customer !== null,
      }}
    >
      {children}
    </CustomerAuthContext.Provider>
  );
};

// ─── Hook ─────────────────────────────────────────────────────────────────────

export const useCustomerAuth = (): CustomerAuthContextType => {
  const context = useContext(CustomerAuthContext);
  if (!context) {
    throw new Error('useCustomerAuth must be used within a CustomerAuthProvider');
  }
  return context;
};
