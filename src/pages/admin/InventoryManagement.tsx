import { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/admin/AdminLayout';
import { getAlertSummary } from '@/lib/alertsService';
import { useAuth } from '@/context/AuthContext';
import { getStoreSettings } from '@/lib/storeSettings';
import { getProducts, ManagedProduct, syncProductsFromSupabase } from '@/lib/productService';
import { getBatchesForVariant } from '@/lib/batchService';
import {
  loadPsgcData,
  getCitiesForProvince,
  getBarangaysForCity,
  findProvinceByName,
  findCityByName,
  PsgcData,
} from '@/lib/psgcService';
import { SearchableSelect } from '@/components/admin/SearchableSelect';
import {
  addSupplier,
  createStockOrder,
  getStockOrders,
  getStockReceivedLogs,
  getStockStatus,
  getSuppliers,
  INBOUND_COURIERS,
  InboundCourier,
  isValidEmail,
  isValidPhPhone,
  markStockOrderReceived,
  normalizePhPhone,
  saveSupplierToSupabase,
  StockOrder,
  StockOrderItem,
  StockReceivedLog,
  StockStatus,
  Supplier,
  syncSuppliersFromSupabase,
  updateStockOrderStatus,
  updateSupplier,
} from '@/lib/inventoryService';

type TabKey = 'list' | 'orders' | 'received' | 'suppliers';

export function InventoryManagement() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const storeSettings = getStoreSettings();
  const lowStockThreshold = storeSettings.receipt.lowStockThreshold;
  const couriers = storeSettings.couriers;

  const [searchParams] = useSearchParams();
  const alertSummary = useMemo(() => getAlertSummary(), []);
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const t = searchParams.get('tab');
    return t === 'orders' || t === 'received' || t === 'suppliers' ? t : 'list';
  });
  const [products, setProducts] = useState<ManagedProduct[]>(() => getProducts());
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => getSuppliers());
  const [stockOrders, setStockOrders] = useState<StockOrder[]>(() => getStockOrders());
  const [receivedLogs, setReceivedLogs] = useState<StockReceivedLog[]>(() => getStockReceivedLogs());
  const [toast, setToast] = useState('');

  // Tab 1 filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [sizeFilter, setSizeFilter] = useState('All');
  const [supplierFilter, setSupplierFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'All' | StockStatus>('All');
  const [expandedVariantKey, setExpandedVariantKey] = useState<string | null>(null);

  // Tab 2: New stock order form
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState(() => suppliers[0]?.id || '');
  const [poCourier, setPoCourier] = useState(() => couriers[0]?.name || '');
  const [poDateOrdered, setPoDateOrdered] = useState(() => new Date().toISOString().split('T')[0]);
  const [poExpectedArrival, setPoExpectedArrival] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().split('T')[0];
  });
  const [poNotes, setPoNotes] = useState('');
  const [poItems, setPoItems] = useState<Array<{ productId: string; variantId: string; qty: number }>>(() => {
    const firstP = products[0];
    const firstV = firstP?.variants[0];
    return firstP && firstV ? [{ productId: firstP.id, variantId: firstV.id, qty: 10 }] : [];
  });

  // Add/Edit Supplier modal
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [newSupName, setNewSupName] = useState('');
  const [newSupContact, setNewSupContact] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [newSupEmail, setNewSupEmail] = useState('');
  const [newSupAddress, setNewSupAddress] = useState('');
  const [newSupProvince, setNewSupProvince] = useState('');
  const [newSupCity, setNewSupCity] = useState('');
  const [newSupBarangay, setNewSupBarangay] = useState('');
  const [newSupStreet, setNewSupStreet] = useState('');
  const [newSupZip, setNewSupZip] = useState('');
  const [newSupCourier, setNewSupCourier] = useState<InboundCourier>('J&T Express');
  const [newSupBrands, setNewSupBrands] = useState('');
  const [supFormError, setSupFormError] = useState('');
  const [supSaving, setSupSaving] = useState(false);
  const [psgcData, setPsgcData] = useState<PsgcData | null>(null);
  const [psgcFailed, setPsgcFailed] = useState(false);

  useEffect(() => {
    void syncSuppliersFromSupabase().then(setSuppliers);
    void syncProductsFromSupabase().then(setProducts);
    void loadPsgcData().then((data) => {
      if (data) {
        setPsgcData(data);
        setPsgcFailed(false);
      } else {
        setPsgcFailed(true);
      }
    });
  }, []);

  // Mark Received modal
  const [receiveTarget, setReceiveTarget] = useState<StockOrder | null>(null);
  const [trackingNumber, setTrackingNumber] = useState('');

  // Tab 3 filters
  const [logSearch, setLogSearch] = useState('');
  const [logSupplier, setLogSupplier] = useState('All');
  const [logSize, setLogSize] = useState('All');
  const [logFromDate, setLogFromDate] = useState('');
  const [logToDate, setLogToDate] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  useEffect(() => {
    const restockParam = searchParams.get('restock');
    if (!restockParam || !isOwner) return;
    const [pId, vId] = restockParam.split(':');
    const prod = products.find((p) => p.id === pId);
    const variant = prod?.variants.find((v) => v.id === vId);
    if (!prod || !variant) return;

    const sup = suppliers.find((s) => s.id === prod.supplierId) || suppliers[0];
    const suggestedQty = Math.max(10, lowStockThreshold * 2 - Number(variant.stock || 0));

    setActiveTab('orders');
    setShowOrderForm(true);
    if (sup) {
      setPoSupplierId(sup.id);
      setPoCourier(sup.inboundCourier);
    }
    setPoItems([{ productId: prod.id, variantId: variant.id, qty: suggestedQty }]);
  }, [searchParams, isOwner, products, suppliers, lowStockThreshold]);

  // Flatten variants for Inventory List
  const variantRows = useMemo(() => {
    const rows: Array<{
      productId: string;
      variantId: string;
      productName: string;
      sku: string;
      size: string;
      category: string;
      stock: number;
      supplier: string;
      courier: string;
      status: StockStatus;
    }> = [];

    products.forEach((p) => {
      const sup = suppliers.find((s) => s.id === p.supplierId);
      const supName = sup?.name || 'Unassigned';
      const supCourier = sup?.inboundCourier || '—';
      p.variants.forEach((v) => {
        rows.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          sku: v.sku,
          size: v.label,
          category: p.category,
          stock: Number(v.stock),
          supplier: supName,
          courier: supCourier,
          status: getStockStatus(Number(v.stock), lowStockThreshold),
        });
      });
    });

    return rows;
  }, [products, suppliers, lowStockThreshold]);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(variantRows.map((r) => r.category)))],
    [variantRows]
  );
  const sizes = useMemo(
    () => ['All', ...Array.from(new Set(variantRows.map((r) => r.size)))],
    [variantRows]
  );
  const supplierNames = useMemo(
    () => ['All', ...suppliers.map((s) => s.name)],
    [suppliers]
  );

  const filteredRows = useMemo(() => {
    const q = search.toLowerCase();
    return variantRows.filter((r) => {
      const matchSearch =
        !q || r.productName.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q);
      const matchCat = categoryFilter === 'All' || r.category === categoryFilter;
      const matchSize = sizeFilter === 'All' || r.size === sizeFilter;
      const matchSup = supplierFilter === 'All' || r.supplier === supplierFilter;
      const matchStatus = statusFilter === 'All' || r.status === statusFilter;
      return matchSearch && matchCat && matchSize && matchSup && matchStatus;
    });
  }, [variantRows, search, categoryFilter, sizeFilter, supplierFilter, statusFilter]);

  // Delayed stock orders counter
  const todayStr = new Date().toISOString().split('T')[0];
  const delayedCount = useMemo(() => {
    return stockOrders.filter(
      (o) =>
        o.status !== 'Received' &&
        o.status !== 'Cancelled' &&
        o.expectedArrival < todayStr
    ).length;
  }, [stockOrders, todayStr]);

  const handleAddPoItem = () => {
    const firstP = products[0];
    const firstV = firstP?.variants[0];
    if (!firstP || !firstV) return;
    setPoItems([...poItems, { productId: firstP.id, variantId: firstV.id, qty: 10 }]);
  };

  const handleCreateStockOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const sup = suppliers.find((s) => s.id === poSupplierId);
    if (!sup || poItems.length === 0) return;

    const items: StockOrderItem[] = [];
    for (const row of poItems) {
      const p = products.find((pr) => pr.id === row.productId);
      const v = p?.variants.find((vr) => vr.id === row.variantId);
      if (p && v && row.qty > 0) {
        items.push({
          productId: p.id,
          productName: p.name,
          variantId: v.id,
          variantLabel: v.label,
          sku: v.sku,
          qty: Number(row.qty),
        });
      }
    }
    if (items.length === 0) return;

    const updated = createStockOrder({
      supplierId: sup.id,
      supplierName: sup.name,
      courier: poCourier || couriers[0]?.name || 'J&T Express',
      dateOrdered: poDateOrdered,
      expectedArrival: poExpectedArrival,
      notes: poNotes.trim(),
      items,
    });
    setStockOrders(updated);
    setShowOrderForm(false);
    setPoNotes('');
    showToast('Stock order created.');
  };

  const openAddSupplier = () => {
    setEditingSupplier(null);
    setNewSupName('');
    setNewSupContact('');
    setNewSupPhone('');
    setNewSupEmail('');
    setNewSupAddress('');
    setNewSupProvince('');
    setNewSupCity('');
    setNewSupBarangay('');
    setNewSupStreet('');
    setNewSupZip('');
    setNewSupCourier('J&T Express');
    setNewSupBrands('');
    setSupFormError('');
    setShowSupplierModal(true);
  };

  const openEditSupplier = (s: Supplier) => {
    setEditingSupplier(s);
    setNewSupName(s.name);
    setNewSupContact(s.contactPerson || '');
    setNewSupPhone(s.phone || '');
    setNewSupEmail(s.email || '');
    setNewSupAddress(s.address || '');

    let matchedProv = s.province || '';
    let matchedCity = s.city || '';
    if (!matchedProv && s.address && psgcData) {
      const parts = s.address.split(',').map((p) => p.trim());
      for (const part of parts) {
        const pMatch = findProvinceByName(psgcData, part);
        if (pMatch) {
          matchedProv = pMatch.name;
          break;
        }
      }
      if (matchedProv) {
        for (const part of parts) {
          const cMatch = findCityByName(psgcData, matchedProv, part);
          if (cMatch) {
            matchedCity = cMatch.name;
            break;
          }
        }
      }
    }

    setNewSupProvince(matchedProv);
    setNewSupCity(matchedCity);
    setNewSupBarangay(s.barangay || '');
    setNewSupStreet(s.street || '');
    setNewSupZip(s.zip || '');
    setNewSupCourier(INBOUND_COURIERS.includes(s.inboundCourier) ? s.inboundCourier : 'J&T Express');
    setNewSupBrands(s.linkedBrands || '');
    setSupFormError('');
    setShowSupplierModal(true);
  };

  const handleAddSupplierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setSupFormError('');

    const cleanPhone = normalizePhPhone(newSupPhone);
    if (!newSupName.trim()) {
      setSupFormError('Supplier name is required.');
      return;
    }
    if (!newSupContact.trim()) {
      setSupFormError('Contact person is required.');
      return;
    }
    if (!isValidPhPhone(cleanPhone)) {
      setSupFormError('Phone number must be 11 digits starting with 09 (or +639).');
      return;
    }
    if (!isValidEmail(newSupEmail)) {
      setSupFormError('Please enter a valid email address.');
      return;
    }
    if (!newSupProvince.trim() || !newSupCity.trim() || !newSupBarangay.trim() || !newSupStreet.trim()) {
      setSupFormError('Province, City/Municipality, Barangay, and Street/Building are required.');
      return;
    }
    if (!INBOUND_COURIERS.includes(newSupCourier)) {
      setSupFormError('Please select an allowed courier.');
      return;
    }

    const formattedAddress = `${newSupStreet.trim()}, Brgy. ${newSupBarangay.trim()}, ${newSupCity.trim()}, ${newSupProvince.trim()}${
      newSupZip.trim() ? ` ${newSupZip.trim()}` : ''
    }`;

    const payload: Omit<Supplier, 'id'> = {
      name: newSupName.trim(),
      contactPerson: newSupContact.trim(),
      phone: cleanPhone,
      email: newSupEmail.trim(),
      address: formattedAddress,
      province: newSupProvince.trim(),
      city: newSupCity.trim(),
      barangay: newSupBarangay.trim(),
      street: newSupStreet.trim(),
      zip: newSupZip.trim(),
      inboundCourier: newSupCourier,
      linkedBrands: newSupBrands.trim(),
    };

    setSupSaving(true);
    const res = await saveSupplierToSupabase(payload, editingSupplier?.id);
    setSupSaving(false);

    if ('error' in res) {
      setSupFormError(res.error);
      return;
    }

    setSuppliers(res.suppliers);
    if (!editingSupplier && res.saved) {
      setPoSupplierId(res.saved.id);
    }
    setShowSupplierModal(false);
    showToast(editingSupplier ? 'Supplier updated.' : 'Supplier added.');
  };

  const handleConfirmReceive = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !receiveTarget) return;
    const res = markStockOrderReceived(receiveTarget.id, trackingNumber);
    setStockOrders(res.orders);
    setReceivedLogs(res.logs);
    setProducts(getProducts());
    setReceiveTarget(null);
    setTrackingNumber('');
    showToast(`Marked ${receiveTarget.id} as Received and updated variant stock.`);
  };

  const filteredLogs = useMemo(() => {
    const q = logSearch.toLowerCase();
    return receivedLogs.filter((l) => {
      const matchSearch =
        !q ||
        l.productName.toLowerCase().includes(q) ||
        l.sku.toLowerCase().includes(q) ||
        l.referencePoId.toLowerCase().includes(q) ||
        l.trackingNumber.toLowerCase().includes(q);
      const matchSup = logSupplier === 'All' || l.supplierName === logSupplier;
      const matchSize = logSize === 'All' || l.size === logSize;
      const matchFrom = !logFromDate || l.dateReceived >= logFromDate;
      const matchTo = !logToDate || l.dateReceived <= logToDate;
      return matchSearch && matchSup && matchSize && matchFrom && matchTo;
    });
  }, [receivedLogs, logSearch, logSupplier, logSize, logFromDate, logToDate]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Inventory</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              {alertSummary.lowStockCount} low-stock, {alertSummary.outOfStockCount} out-of-stock, Alert threshold: {alertSummary.threshold}
            </p>
          </div>
          {!isOwner && (
            <span className="inline-flex items-center px-3 py-1 rounded-full bg-stone-100 text-stone-600 text-xs font-semibold">
              View Only (Staff)
            </span>
          )}
        </div>

        {toast && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700">
            {toast}
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#EBE5DF] pb-3">
          {[
            { key: 'list' as TabKey, label: 'Inventory List' },
            { key: 'orders' as TabKey, label: `Stock Orders${delayedCount > 0 ? ` (${delayedCount} Delayed)` : ''}` },
            { key: 'received' as TabKey, label: 'Stock Received' },
            { key: 'suppliers' as TabKey, label: `Suppliers (${suppliers.length})` },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === t.key
                  ? 'bg-[#B86544] text-white shadow-xs'
                  : 'bg-white border border-[#EBE5DF] text-stone-600 hover:bg-[#FAF7F2]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* ─── TAB 1: INVENTORY LIST ─── */}
        {activeTab === 'list' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                placeholder="Search product or SKU..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
              />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c === 'All' ? 'All Categories' : c}</option>
                ))}
              </select>
              <select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                {sizes.map((s) => (
                  <option key={s} value={s}>{s === 'All' ? 'All Sizes' : s}</option>
                ))}
              </select>
              <select
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                {supplierNames.map((s) => (
                  <option key={s} value={s}>{s === 'All' ? 'All Suppliers' : s}</option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'All' | StockStatus)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                <option value="All">All Status</option>
                <option value="In Stock">In Stock</option>
                <option value="Low Stock">Low Stock</option>
                <option value="Out of Stock">Out of Stock</option>
              </select>
            </div>

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-hidden">
              <table className="responsive-table text-left">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">SKU</th>
                    <th className="py-3 px-4">Size / Package</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Stock</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Inbound Courier</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {filteredRows.map((row) => {
                    const rowKey = `${row.productId}-${row.variantId}`;
                    const isExpanded = expandedVariantKey === rowKey;
                    const batches = isExpanded ? getBatchesForVariant(row.productId, row.variantId) : [];
                    const firstNonZeroIdx = batches.findIndex((b) => b.remainingQty > 0);
                    return (
                      <>
                        <tr
                          key={rowKey}
                          onClick={() => setExpandedVariantKey(isExpanded ? null : rowKey)}
                          className="hover:bg-[#FAF7F2]/60 cursor-pointer"
                        >
                          <td data-label="Product" className="py-3 px-4 font-semibold text-[#221C1A]">
                            <span className="mr-1.5 text-[10px] text-stone-400">{isExpanded ? '▼' : '▶'}</span>
                            {row.productName}
                          </td>
                          <td data-label="SKU" className="py-3 px-4 font-mono text-stone-600">{row.sku}</td>
                          <td data-label="Size" className="py-3 px-4 text-stone-600">{row.size}</td>
                          <td data-label="Category" className="py-3 px-4 text-stone-600">{row.category}</td>
                          <td data-label="Stock" className="py-3 px-4 font-bold text-[#221C1A]">{row.stock}</td>
                          <td data-label="Supplier" className="py-3 px-4 text-stone-600">{row.supplier}</td>
                          <td data-label="Courier" className="py-3 px-4 text-stone-600">{row.courier}</td>
                          <td data-label="Status" className="py-3 px-4">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                row.status === 'Out of Stock'
                                  ? 'bg-red-100 text-red-700'
                                  : row.status === 'Low Stock'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr key={`${rowKey}-batches`} className="bg-[#FAF7F2]/80">
                            <td colSpan={8} className="px-6 py-3">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-2">
                                FIFO Batches (Oldest First)
                              </p>
                              <div className="space-y-1.5">
                                {batches.map((b, bIdx) => (
                                  <div
                                    key={b.id}
                                    className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-[#EBE5DF] text-[11px]"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono font-bold text-[#221C1A]">{b.batchCode}</span>
                                      <span className="text-stone-500">Received: {b.dateReceived}</span>
                                      <span className="text-stone-400">({b.sourceRef})</span>
                                      {bIdx === firstNonZeroIdx && (
                                        <span className="px-2 py-0.5 rounded-full bg-[#B86544]/10 text-[#B86544] font-bold text-[10px]">
                                          Next to Deduct (FIFO)
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-4">
                                      <span className="text-stone-500">Unit Cost: ₱{b.unitCost.toFixed(2)}</span>
                                      <span className="font-bold text-[#221C1A]">
                                        {b.remainingQty} / {b.initialQty} remaining
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-stone-400">
                        No variants match your filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ─── TAB 2: STOCK ORDERS ─── */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
              <p className="text-xs text-amber-900">
                Suppliers are contacted outside the system (message, call or email). Update the status here when the supplier confirms.
              </p>
              <div className="flex items-center gap-3 flex-shrink-0">
                {delayedCount > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-xs font-bold">
                    {delayedCount} Delayed
                  </span>
                )}
                {isOwner && (
                  <button
                    onClick={() => setShowOrderForm((v) => !v)}
                    className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold"
                  >
                    {showOrderForm ? 'Close Form' : '+ New stock order'}
                  </button>
                )}
              </div>
            </div>

            {isOwner && showOrderForm && (
              <form
                onSubmit={handleCreateStockOrder}
                className="bg-white rounded-2xl border border-[#EBE5DF] p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#221C1A]">New Stock Order</h2>
                  <button
                    type="button"
                    onClick={() => setShowSupplierModal(true)}
                    className="text-xs font-semibold text-[#B86544] hover:underline"
                  >
                    + Add Supplier
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Supplier</label>
                    <select
                      value={poSupplierId}
                      onChange={(e) => setPoSupplierId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                    >
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Usual Inbound Courier</label>
                    <select
                      value={poCourier}
                      onChange={(e) => setPoCourier(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                    >
                      {couriers.map((c) => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Date Ordered</label>
                    <input
                      type="date"
                      value={poDateOrdered}
                      onChange={(e) => setPoDateOrdered(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Expected Arrival</label>
                    <input
                      type="date"
                      value={poExpectedArrival}
                      onChange={(e) => setPoExpectedArrival(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold uppercase text-stone-400">Products &amp; Variants</label>
                    <button
                      type="button"
                      onClick={handleAddPoItem}
                      className="text-xs font-semibold text-[#B86544] hover:underline"
                    >
                      + Add another product
                    </button>
                  </div>
                  {poItems.map((item, idx) => {
                    const selectedProd = products.find((p) => p.id === item.productId) || products[0];
                    return (
                      <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <select
                          value={item.productId}
                          onChange={(e) => {
                            const p = products.find((pr) => pr.id === e.target.value);
                            const next = [...poItems];
                            next[idx] = {
                              productId: e.target.value,
                              variantId: p?.variants[0]?.id || '',
                              qty: item.qty,
                            };
                            setPoItems(next);
                          }}
                          className="sm:col-span-5 px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        <select
                          value={item.variantId}
                          onChange={(e) => {
                            const next = [...poItems];
                            next[idx].variantId = e.target.value;
                            setPoItems(next);
                          }}
                          className="sm:col-span-4 px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                        >
                          {(selectedProd?.variants || []).map((v) => (
                            <option key={v.id} value={v.id}>{v.label} ({v.sku})</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          value={item.qty}
                          onChange={(e) => {
                            const next = [...poItems];
                            next[idx].qty = Math.max(1, Number(e.target.value));
                            setPoItems(next);
                          }}
                          className="sm:col-span-2 px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setPoItems(poItems.filter((_, i) => i !== idx))}
                          className="sm:col-span-1 text-xs text-red-500 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Notes</label>
                  <input
                    type="text"
                    value={poNotes}
                    onChange={(e) => setPoNotes(e.target.value)}
                    placeholder="Optional supplier notes..."
                    className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold"
                  >
                    Create Stock Order
                  </button>
                </div>
              </form>
            )}

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">PO ID</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Total Items</th>
                    <th className="py-3 px-4">Total Qty</th>
                    <th className="py-3 px-4">Date Ordered</th>
                    <th className="py-3 px-4">Expected Arrival</th>
                    <th className="py-3 px-4">Inbound Courier</th>
                    <th className="py-3 px-4">Status</th>
                    {isOwner && <th className="py-3 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {stockOrders.map((po) => {
                    const totalQty = po.items.reduce((s, i) => s + i.qty, 0);
                    return (
                      <tr key={po.id} className="hover:bg-[#FAF7F2]/60">
                        <td className="py-3 px-4 font-mono font-bold text-[#221C1A]">{po.id}</td>
                        <td className="py-3 px-4">{po.supplierName}</td>
                        <td className="py-3 px-4">{po.items.length}</td>
                        <td className="py-3 px-4 font-semibold">{totalQty}</td>
                        <td className="py-3 px-4">{po.dateOrdered}</td>
                        <td className="py-3 px-4">{po.expectedArrival}</td>
                        <td className="py-3 px-4">{po.courier}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              po.status === 'Received'
                                ? 'bg-emerald-100 text-emerald-700'
                                : po.status === 'Delayed'
                                ? 'bg-red-100 text-red-700'
                                : po.status === 'Cancelled'
                                ? 'bg-stone-100 text-stone-600'
                                : 'bg-blue-100 text-blue-700'
                            }`}
                          >
                            {po.status}
                          </span>
                        </td>
                        {isOwner && (
                          <td className="py-3 px-4 text-right space-x-2">
                            {po.status !== 'Received' && po.status !== 'Cancelled' && (
                              <>
                                <button
                                  onClick={() => setReceiveTarget(po)}
                                  className="px-3 py-1 rounded-lg bg-[#B86544] text-white text-[11px] font-semibold hover:bg-[#a05537]"
                                >
                                  Mark received
                                </button>
                                <button
                                  onClick={() =>
                                    setStockOrders(updateStockOrderStatus(po.id, 'Cancelled'))
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-stone-200 text-stone-600 text-[11px] hover:bg-stone-50"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {stockOrders.length === 0 && (
                    <tr>
                      <td colSpan={isOwner ? 9 : 8} className="py-8 text-center text-stone-400">
                        No stock orders yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ─── TAB 3: STOCK RECEIVED ─── */}
        {activeTab === 'received' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                placeholder="Search product, SKU, PO ID..."
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              />
              <select
                value={logSupplier}
                onChange={(e) => setLogSupplier(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                {supplierNames.map((s) => (
                  <option key={s} value={s}>{s === 'All' ? 'All Suppliers' : s}</option>
                ))}
              </select>
              <select
                value={logSize}
                onChange={(e) => setLogSize(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              >
                {sizes.map((s) => (
                  <option key={s} value={s}>{s === 'All' ? 'All Sizes' : s}</option>
                ))}
              </select>
              <input
                type="date"
                value={logFromDate}
                onChange={(e) => setLogFromDate(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              />
              <input
                type="date"
                value={logToDate}
                onChange={(e) => setLogToDate(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs"
              />
            </div>

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">Date Received</th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Size</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Inbound Courier</th>
                    <th className="py-3 px-4">Tracking #</th>
                    <th className="py-3 px-4">Qty Received</th>
                    <th className="py-3 px-4">Reference (PO ID)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAF7F2]/60">
                      <td className="py-3 px-4">{log.dateReceived}</td>
                      <td className="py-3 px-4 font-semibold text-[#221C1A]">{log.productName}</td>
                      <td className="py-3 px-4">{log.size}</td>
                      <td className="py-3 px-4">{log.supplierName}</td>
                      <td className="py-3 px-4">{log.courier}</td>
                      <td className="py-3 px-4 font-mono">{log.trackingNumber}</td>
                      <td className="py-3 px-4 font-bold text-emerald-700">+{log.qtyReceived}</td>
                      <td className="py-3 px-4 font-mono">{log.referencePoId}</td>
                    </tr>
                  ))}
                  {filteredLogs.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-stone-400">
                        No stock received records yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {/* ─── TAB 4: SUPPLIERS ─── */}
        {activeTab === 'suppliers' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-wider text-stone-600">
                SUPPLIERS ({suppliers.length})
              </h2>
              {isOwner && (
                <button
                  onClick={openAddSupplier}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold"
                >
                  + Add Supplier
                </button>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-hidden">
              <table className="responsive-table text-left">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Phone &amp; Email</th>
                    <th className="py-3 px-4">Address</th>
                    <th className="py-3 px-4">Courier</th>
                    <th className="py-3 px-4">Linked Brands / Products</th>
                    {isOwner && <th className="py-3 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-[#FAF7F2]/60">
                      <td data-label="Supplier" className="py-3 px-4 font-semibold text-[#221C1A]">{s.name}</td>
                      <td data-label="Contact" className="py-3 px-4 text-stone-600">{s.contactPerson || '—'}</td>
                      <td data-label="Phone & Email" className="py-3 px-4">
                        <div className="text-[#221C1A]">{s.phone || '—'}</div>
                        <div className="text-[11px] text-stone-500 break-all">{s.email || '—'}</div>
                      </td>
                      <td data-label="Address" className="py-3 px-4 text-stone-600">{s.address || '—'}</td>
                      <td data-label="Courier" className="py-3 px-4 text-stone-600">{s.inboundCourier}</td>
                      <td data-label="Linked Brands" className="py-3 px-4 text-stone-600">{s.linkedBrands || '—'}</td>
                      {isOwner && (
                        <td data-label="Action" className="py-3 px-4 text-right">
                          <button
                            onClick={() => openEditSupplier(s)}
                            className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#B86544] hover:bg-[#FAF7F2]"
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {suppliers.length === 0 && (
                    <tr>
                      <td colSpan={isOwner ? 7 : 6} className="py-8 text-center text-stone-400">
                        No suppliers added yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Supplier Modal */}
      {isOwner && showSupplierModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleAddSupplierSubmit}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-5 sm:p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-3"
          >
            <h3 className="text-base font-bold text-[#221C1A]">
              {editingSupplier ? 'Edit Supplier' : 'Add Supplier'}
            </h3>

            {supFormError && (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {supFormError}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Supplier Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Supplier Name"
                value={newSupName}
                onChange={(e) => setNewSupName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Contact Person <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="Contact Person"
                value={newSupContact}
                onChange={(e) => setNewSupContact(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Phone (09xxxxxxxxx) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="09171234567"
                  value={newSupPhone}
                  onChange={(e) => setNewSupPhone(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Email <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  placeholder="orders@supplier.ph"
                  value={newSupEmail}
                  onChange={(e) => setNewSupEmail(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                />
              </div>
            </div>

            {editingSupplier && newSupAddress && !editingSupplier.province && (
              <p className="text-[11px] text-stone-500 bg-[#FAF7F2] px-3 py-1.5 rounded-lg border border-[#EBE5DF]">
                Previous address: {newSupAddress}
              </p>
            )}

            {psgcData && !psgcFailed ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <SearchableSelect
                  label="Province"
                  required
                  value={newSupProvince}
                  options={psgcData.provinces.map((p) => p.name)}
                  placeholder="Select province"
                  onChange={(val) => {
                    setNewSupProvince(val);
                    setNewSupCity('');
                    setNewSupBarangay('');
                  }}
                />
                <SearchableSelect
                  label="City / Municipality"
                  required
                  value={newSupCity}
                  options={getCitiesForProvince(psgcData, newSupProvince).map((c) => c.name)}
                  placeholder="Select city"
                  disabled={!newSupProvince}
                  onChange={(val) => {
                    setNewSupCity(val);
                    setNewSupBarangay('');
                  }}
                />
                <SearchableSelect
                  label="Barangay"
                  required
                  value={newSupBarangay}
                  options={getBarangaysForCity(psgcData, newSupProvince, newSupCity)}
                  placeholder="Select barangay"
                  disabled={!newSupCity}
                  onChange={(val) => setNewSupBarangay(val)}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Province <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Province"
                    value={newSupProvince}
                    onChange={(e) => setNewSupProvince(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    City / Municipality <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="City / Municipality"
                    value={newSupCity}
                    onChange={(e) => setNewSupCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Barangay <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Barangay"
                    value={newSupBarangay}
                    onChange={(e) => setNewSupBarangay(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Street / Building <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Unit, Building, Street Name"
                  value={newSupStreet}
                  onChange={(e) => setNewSupStreet(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  ZIP Code
                </label>
                <input
                  type="text"
                  placeholder="Optional"
                  value={newSupZip}
                  onChange={(e) => setNewSupZip(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Usual Inbound Courier <span className="text-red-500">*</span>
              </label>
              <select
                value={newSupCourier}
                onChange={(e) => setNewSupCourier(e.target.value as InboundCourier)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
              >
                {INBOUND_COURIERS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                Linked Brands / Products
              </label>
              <input
                type="text"
                placeholder="e.g. American Crew, Dyson"
                value={newSupBrands}
                onChange={(e) => setNewSupBrands(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSupplierModal(false)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={supSaving}
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold disabled:opacity-60"
              >
                {supSaving ? 'Saving...' : 'Save Supplier'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mark Received Modal */}
      {isOwner && receiveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleConfirmReceive}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-sm space-y-4"
          >
            <h3 className="text-base font-bold text-[#221C1A]">
              Mark {receiveTarget.id} as Received
            </h3>
            <p className="text-xs text-stone-600">
              This will add the ordered quantities to each variant&apos;s stock and create a Stock Received log entry.
            </p>
            <input
              type="text"
              placeholder="Tracking Number (optional)"
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold"
              >
                Confirm Received
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}

export default InventoryManagement;
