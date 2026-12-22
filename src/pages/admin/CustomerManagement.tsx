import { useState, useMemo, useEffect } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  addWalkInCustomer,
  CustomerStatus,
  CustomerType,
  getCustomerPurchaseHistory,
  getCustomers,
  ManagedCustomer,
  syncCustomersFromSupabase,
} from '@/lib/customerService';

export function CustomerManagement() {
  const [customers, setCustomers] = useState<ManagedCustomer[]>(() => getCustomers());

  useEffect(() => {
    let active = true;
    const pull = () => {
      void syncCustomersFromSupabase().then((list) => {
        if (active) setCustomers(list);
      });
    };
    pull();
    const timer = setInterval(pull, 5000);
    window.addEventListener('focus', pull);
    window.addEventListener('storage', pull);

    const channel =
      isSupabaseConfigured && supabase
        ? supabase
            .channel('customers-realtime')
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'customers' },
              () => {
                pull();
              }
            )
            .subscribe()
        : null;

    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', pull);
      window.removeEventListener('storage', pull);
      if (channel && supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, []);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | CustomerStatus>('All');
  const [typeFilter, setTypeFilter] = useState<'All' | CustomerType>('All');

  // Add Walk-in Customer Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [walkInForm, setWalkInForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
  });
  const [formError, setFormError] = useState('');

  // View Customer Profile Modal
  const [selectedCustomer, setSelectedCustomer] = useState<ManagedCustomer | null>(null);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return customers.filter((c) => {
      const matchSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q);
      const matchStatus = statusFilter === 'All' || c.status === statusFilter;
      const matchType = typeFilter === 'All' || c.type === typeFilter;
      return matchSearch && matchStatus && matchType;
    });
  }, [customers, search, statusFilter, typeFilter]);

  const handleAddWalkIn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInForm.name.trim()) {
      setFormError('Full name is required.');
      return;
    }
    if (!walkInForm.phone.trim()) {
      setFormError('Phone number is required.');
      return;
    }
    addWalkInCustomer(walkInForm);
    setCustomers(getCustomers());
    setWalkInForm({ name: '', phone: '', email: '', address: '' });
    setFormError('');
    setShowAddModal(false);
  };

  const purchaseHistory = useMemo(() => {
    if (!selectedCustomer) return [];
    return getCustomerPurchaseHistory(selectedCustomer);
  }, [selectedCustomer]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Customers</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              Registered storefront customers and walk-in customers.
            </p>
          </div>
          <button
            onClick={() => {
              setFormError('');
              setShowAddModal(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
          >
            + Add walk-in customer
          </button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder="Search by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | CustomerStatus)}
            className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
          >
            <option value="All">All Status</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'All' | CustomerType)}
            className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
          >
            <option value="All">All Types</option>
            <option value="Registered">Registered</option>
            <option value="Walk-in">Walk-in</option>
          </select>
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Email / Phone</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4">Orders</th>
                <th className="py-3 px-4">Total Spent</th>
                <th className="py-3 px-4">Last Order</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {filtered.map((c) => (
                <tr key={c.id} className="hover:bg-[#FAF7F2]/60">
                  <td className="py-3 px-4 font-semibold text-[#221C1A]">{c.name}</td>
                  <td className="py-3 px-4">
                    <div className="text-[#221C1A]">{c.email || '—'}</div>
                    <div className="text-[11px] text-stone-500">{c.phone || '—'}</div>
                  </td>
                  <td className="py-3 px-4 text-stone-600 max-w-[200px] truncate">{c.location}</td>
                  <td className="py-3 px-4 font-semibold">{c.ordersCount}</td>
                  <td className="py-3 px-4 font-semibold">
                    ₱{c.totalSpent.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-4 text-stone-600">{c.lastOrderDate}</td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        c.type === 'Registered'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-purple-100 text-purple-700'
                      }`}
                    >
                      {c.type}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        c.status === 'Active'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {c.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => setSelectedCustomer(c)}
                      className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#B86544] hover:bg-[#FAF7F2]"
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-stone-400">
                    No customers match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Walk-in Customer Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleAddWalkIn}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-md space-y-4"
          >
            <h3 className="text-base font-bold text-[#221C1A]">Add Walk-in Customer</h3>
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formError}
              </div>
            )}
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                value={walkInForm.name}
                onChange={(e) => setWalkInForm({ ...walkInForm, name: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="Juan Dela Cruz"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Phone Number *
              </label>
              <input
                type="text"
                value={walkInForm.phone}
                onChange={(e) => setWalkInForm({ ...walkInForm, phone: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="09171234567"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Email (optional)
              </label>
              <input
                type="email"
                value={walkInForm.email}
                onChange={(e) => setWalkInForm({ ...walkInForm, email: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="customer@email.com"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Delivery Address
              </label>
              <input
                type="text"
                value={walkInForm.address}
                onChange={(e) => setWalkInForm({ ...walkInForm, address: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="Street, Barangay, City"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold"
              >
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Customer Profile Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-2xl max-h-[85vh] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-serif font-bold text-[#221C1A]">
                  {selectedCustomer.name}
                </h3>
                <p className="text-xs text-stone-500">
                  {selectedCustomer.type} Customer · {selectedCustomer.status}
                </p>
              </div>
              <button
                onClick={() => setSelectedCustomer(null)}
                className="text-stone-400 hover:text-stone-700 text-lg leading-none"
              >
                ×
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#FAF7F2] rounded-xl p-4 text-xs">
              <div>
                <span className="text-stone-400 font-bold uppercase text-[10px]">Email:</span>
                <p className="font-medium">{selectedCustomer.email || '—'}</p>
              </div>
              <div>
                <span className="text-stone-400 font-bold uppercase text-[10px]">Phone:</span>
                <p className="font-medium">{selectedCustomer.phone || '—'}</p>
              </div>
              <div className="sm:col-span-2">
                <span className="text-stone-400 font-bold uppercase text-[10px]">Location:</span>
                <p className="font-medium">{selectedCustomer.location}</p>
              </div>
              <div>
                <span className="text-stone-400 font-bold uppercase text-[10px]">Completed Orders:</span>
                <p className="font-bold">{selectedCustomer.ordersCount}</p>
              </div>
              <div>
                <span className="text-stone-400 font-bold uppercase text-[10px]">Total Spent:</span>
                <p className="font-bold text-[#B86544]">
                  ₱{selectedCustomer.totalSpent.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-stone-400 mb-2">
                Purchase History (Online Orders &amp; Walk-in Sales)
              </h4>
              {purchaseHistory.length === 0 ? (
                <p className="text-xs text-stone-400 py-4 text-center border border-dashed border-[#EBE5DF] rounded-xl">
                  No purchase history yet.
                </p>
              ) : (
                <div className="border border-[#EBE5DF] rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-[#FAF7F2] border-b border-[#EBE5DF] text-[10px] font-bold uppercase text-stone-400">
                        <th className="py-2 px-3">ID</th>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Channel</th>
                        <th className="py-2 px-3">Items</th>
                        <th className="py-2 px-3">Total</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {purchaseHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="py-2 px-3 font-mono font-semibold">{h.id}</td>
                          <td className="py-2 px-3">{h.date || '—'}</td>
                          <td className="py-2 px-3">{h.channel}</td>
                          <td className="py-2 px-3 max-w-[180px] truncate">{h.itemsSummary}</td>
                          <td className="py-2 px-3 font-semibold">
                            ₱{h.total.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-2 px-3 capitalize">{h.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}

export default CustomerManagement;
