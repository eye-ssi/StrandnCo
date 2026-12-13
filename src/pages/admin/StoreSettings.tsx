import { useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { fetchAlertSummaryFromSupabase } from '@/lib/alertsService';
import { supabase } from '@/lib/supabase';
import {
  ALL_PAYMENT_METHODS,
  CourierOption,
  getStoreSettings,
  saveStoreSettings,
  StoreSettingsData,
} from '@/lib/storeSettings';
import {
  getLastSyncTime,
  getSyncLogs,
  sendDailySalesSummary,
  SyncLogEntry,
} from '@/lib/dailySyncService';

type TabKey = 'profile' | 'payments' | 'delivery' | 'receipt';

export function StoreSettings() {
  const [activeTab, setActiveTab] = useState<TabKey>('profile');
  const [settings, setSettings] = useState<StoreSettingsData>(() => getStoreSettings());
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [lastSync, setLastSync] = useState(() => getLastSyncTime());
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>(() => getSyncLogs());

  const showSaved = (msg: string) => {
    setError('');
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg(''), 3000);
  };

  const handleSaveProfile = () => {
    const { businessName, tagline, address, phone, email } = settings.profile;
    if (!businessName.trim() || !tagline.trim() || !address.trim() || !phone.trim() || !email.trim()) {
      setError('All Store Profile fields are required.');
      return;
    }
    saveStoreSettings(settings);
    setIsEditingProfile(false);
    showSaved('Store Profile saved.');
  };

  const handleSavePayments = () => {
    const anyEnabled = ALL_PAYMENT_METHODS.some((m) => settings.payments[m]);
    if (!anyEnabled) {
      setError('At least one payment method must be enabled.');
      return;
    }
    saveStoreSettings(settings);
    showSaved('Payment methods saved.');
  };

  const handleCourierChange = (id: string, field: keyof CourierOption, value: string | number) => {
    setSettings((prev) => ({
      ...prev,
      couriers: prev.couriers.map((c) => (c.id === id ? { ...c, [field]: value } : c)),
    }));
  };

  const handleAddCourier = () => {
    setSettings((prev) => ({
      ...prev,
      couriers: [
        ...prev.couriers,
        { id: `c-${Date.now()}`, name: '', shippingFee: 0, estimatedDays: 1 },
      ],
    }));
  };

  const handleRemoveCourier = (id: string) => {
    setSettings((prev) => ({
      ...prev,
      couriers: prev.couriers.filter((c) => c.id !== id),
    }));
  };

  const handleSaveDelivery = () => {
    if (settings.couriers.length === 0) {
      setError('At least one courier is required.');
      return;
    }
    for (const c of settings.couriers) {
      if (!c.name.trim()) {
        setError('Every courier must have a name.');
        return;
      }
      if (Number(c.shippingFee) < 0 || Number.isNaN(Number(c.shippingFee))) {
        setError('Shipping fee must be 0 or higher.');
        return;
      }
      if (Number(c.estimatedDays) < 0 || Number.isNaN(Number(c.estimatedDays))) {
        setError('Estimated days must be 0 or higher.');
        return;
      }
    }
    saveStoreSettings(settings);
    showSaved('Delivery couriers saved.');
  };

  const handleSaveReceipt = () => {
    const { lowStockThreshold, freeShippingMinimum, currency, receiptHeader, receiptFooter, dailySyncTime } =
      settings.receipt;
    if (!currency.trim() || !receiptHeader.trim() || !receiptFooter.trim() || !dailySyncTime.trim()) {
      setError('All Receipt fields are required.');
      return;
    }
    if (Number(lowStockThreshold) < 1 || Number.isNaN(Number(lowStockThreshold))) {
      setError('Low-stock threshold must be at least 1.');
      return;
    }
    if (Number(freeShippingMinimum) < 0 || Number.isNaN(Number(freeShippingMinimum))) {
      setError('Free shipping minimum must be 0 or higher.');
      return;
    }
    saveStoreSettings(settings);
    const token = localStorage.getItem('strand_portal_token') || '';
    if (supabase && token) {
      void supabase
        .rpc('update_low_stock_threshold', {
          p_token: token,
          p_threshold: Number(lowStockThreshold),
        })
        .then(() => fetchAlertSummaryFromSupabase());
    }
    showSaved('Receipt & threshold settings saved.');
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'profile', label: 'Store Profile' },
    { key: 'payments', label: 'Payments' },
    { key: 'delivery', label: 'Delivery' },
    { key: 'receipt', label: 'Receipt' },
  ];

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Store Settings</h1>
          <p className="text-xs text-[#6B5D54] mt-1">
            Manage store profile, enabled payment methods, delivery couriers, and receipt rules.
          </p>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#EBE5DF] pb-3">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => {
                setActiveTab(tab.key);
                setError('');
              }}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === tab.key
                  ? 'bg-[#B86544] text-white shadow-xs'
                  : 'bg-white border border-[#EBE5DF] text-stone-600 hover:bg-[#FAF7F2]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
        {savedMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700">
            {savedMsg}
          </div>
        )}

        {/* Tab 1: Store Profile */}
        {activeTab === 'profile' && (
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#221C1A]">Store Profile</h2>
              {!isEditingProfile ? (
                <button
                  onClick={() => setIsEditingProfile(true)}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
                >
                  Edit store info
                </button>
              ) : (
                <button
                  onClick={handleSaveProfile}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
                >
                  Save changes
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Business Name *
                </label>
                <input
                  type="text"
                  disabled={!isEditingProfile}
                  value={settings.profile.businessName}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: { ...settings.profile, businessName: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Status *
                </label>
                <select
                  disabled={!isEditingProfile}
                  value={settings.profile.status}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: {
                        ...settings.profile,
                        status: e.target.value as 'Active' | 'Inactive',
                      },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Tagline *
                </label>
                <input
                  type="text"
                  disabled={!isEditingProfile}
                  value={settings.profile.tagline}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: { ...settings.profile, tagline: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Address *
                </label>
                <input
                  type="text"
                  disabled={!isEditingProfile}
                  value={settings.profile.address}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: { ...settings.profile, address: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Phone *
                </label>
                <input
                  type="text"
                  disabled={!isEditingProfile}
                  value={settings.profile.phone}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: { ...settings.profile, phone: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Email *
                </label>
                <input
                  type="email"
                  disabled={!isEditingProfile}
                  value={settings.profile.email}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      profile: { ...settings.profile, email: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs disabled:bg-stone-50 disabled:text-stone-600 focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Payments */}
        {activeTab === 'payments' && (
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#221C1A]">Payment Methods</h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Only enabled methods appear as payment options in the admin Sales page.
                </p>
              </div>
              <button
                onClick={handleSavePayments}
                className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
              >
                Save changes
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ALL_PAYMENT_METHODS.map((method) => (
                <label
                  key={method}
                  className="flex items-center gap-3 p-3.5 rounded-xl border border-[#EBE5DF] hover:bg-[#FAF7F2] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(settings.payments[method])}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        payments: { ...settings.payments, [method]: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-[#B86544]"
                  />
                  <span className="text-xs font-semibold text-[#221C1A]">{method}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Tab 3: Delivery */}
        {activeTab === 'delivery' && (
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#221C1A]">Delivery Couriers</h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  These couriers fill the courier dropdowns in Orders and Stock Orders.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleAddCourier}
                  className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold text-stone-700 hover:bg-[#FAF7F2]"
                >
                  + Add Courier
                </button>
                <button
                  onClick={handleSaveDelivery}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
                >
                  Save changes
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {settings.couriers.map((courier) => (
                <div
                  key={courier.id}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end p-3.5 rounded-xl border border-[#EBE5DF]"
                >
                  <div className="sm:col-span-5">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                      Courier Name *
                    </label>
                    <input
                      type="text"
                      value={courier.name}
                      onChange={(e) => handleCourierChange(courier.id, 'name', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                      Shipping Fee (₱) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={courier.shippingFee}
                      onChange={(e) =>
                        handleCourierChange(courier.id, 'shippingFee', Number(e.target.value))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                      Est. Days *
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={courier.estimatedDays}
                      onChange={(e) =>
                        handleCourierChange(courier.id, 'estimatedDays', Number(e.target.value))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                    />
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveCourier(courier.id)}
                      className="px-2.5 py-2 text-xs font-semibold text-red-500 hover:bg-red-50 rounded-lg"
                      title="Remove courier"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 4: Receipt */}
        {activeTab === 'receipt' && (
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#221C1A]">Receipt &amp; Thresholds</h2>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Last sync: <span className="font-semibold text-[#221C1A]">{lastSync}</span> · Changed sync time takes effect from the next day.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const res = sendDailySalesSummary();
                    setSyncLogs(res.logs);
                    setLastSync(getLastSyncTime());
                    showSaved('Daily sales summary synced.');
                  }}
                  className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold text-[#221C1A] hover:bg-[#FAF7F2]"
                >
                  Run sync now
                </button>
                <button
                  onClick={handleSaveReceipt}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
                >
                  Save changes
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Low-Stock Threshold *
                </label>
                <input
                  type="number"
                  min={0}
                  value={settings.receipt.lowStockThreshold}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: {
                        ...settings.receipt,
                        lowStockThreshold: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Free Shipping Minimum (₱) *
                </label>
                <input
                  type="number"
                  min={0}
                  value={settings.receipt.freeShippingMinimum}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: {
                        ...settings.receipt,
                        freeShippingMinimum: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Currency *
                </label>
                <input
                  type="text"
                  value={settings.receipt.currency}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: { ...settings.receipt, currency: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Daily Sync Time *
                </label>
                <input
                  type="text"
                  value={settings.receipt.dailySyncTime}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: { ...settings.receipt, dailySyncTime: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
                <p className="text-[11px] text-stone-500 mt-1">
                  The sales summary is sent to the company system automatically at this time every day.
                </p>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Receipt Header *
                </label>
                <input
                  type="text"
                  value={settings.receipt.receiptHeader}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: { ...settings.receipt, receiptHeader: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Receipt Footer *
                </label>
                <input
                  type="text"
                  value={settings.receipt.receiptFooter}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      receipt: { ...settings.receipt, receiptFooter: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

export default StoreSettings;
