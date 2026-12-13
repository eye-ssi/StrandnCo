import { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/admin/AdminLayout';
import { fetchAlertSummaryFromSupabase, getAlertSummary } from '@/lib/alertsService';
import { useAuth } from '@/context/AuthContext';
import { getStoreSettings } from '@/lib/storeSettings';
import { getProducts, ManagedProduct, syncProductsFromSupabase } from '@/lib/productService';
import {
  fetchBatchesForVariantFromSupabase,
  getBatchesForVariant,
  InventoryBatch,
} from '@/lib/batchService';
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
  cancelStockOrderRpc,
  createStockOrderRpc,
  fetchStockOrdersFromSupabase,
  fetchStockReceivedFromSupabase,
  getDisplayStockOrderStatus,
  getStockOrders,
  getStockReceivedLogs,
  getStockStatus,
  getSuppliers,
  INBOUND_COURIERS,
  InboundCourier,
  isValidEmail,
  isValidPhPhone,
  normalizePhPhone,
  receiveStockOrderRpc,
  saveSupplierToSupabase,
  StockOrder,
  StockReceivedLog,
  StockStatus,
  Supplier,
  syncSuppliersFromSupabase,
} from '@/lib/inventoryService';

type TabKey = 'list' | 'orders' | 'received' | 'suppliers';

export function InventoryManagement() {
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const storeSettings = getStoreSettings();
  const lowStockThreshold = storeSettings.receipt.lowStockThreshold;
  const couriers = storeSettings.couriers;

  const [searchParams] = useSearchParams();
  const [alertSummary, setAlertSummary] = useState(() => getAlertSummary());
  const effectiveThreshold = alertSummary.threshold || lowStockThreshold;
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
  const [poCourier, setPoCourier] = useState<InboundCourier>(() =>
    suppliers[0]?.inboundCourier && INBOUND_COURIERS.includes(suppliers[0].inboundCourier)
      ? suppliers[0].inboundCourier
      : 'J&T Express'
  );
  const [poDateOrdered, setPoDateOrdered] = useState(() => new Date().toISOString().split('T')[0]);
  const [poExpectedArrival, setPoExpectedArrival] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().split('T')[0];
  });
  const [poInitialStatus, setPoInitialStatus] = useState<'Draft' | 'Ordered' | 'Received now'>('Ordered');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<
    Array<{ productId: string; unitCost: string; qtyByVariant: Record<string, number> }>
  >(() => {
    const firstP = products[0];
    return firstP ? [{ productId: firstP.id, unitCost: '', qtyByVariant: {} }] : [];
  });
  const [poFormError, setPoFormError] = useState('');
  const [poSaving, setPoSaving] = useState(false);

  // Stock order Details / Cancel / Receive modals
  const [detailOrder, setDetailOrder] = useState<StockOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [orderActionLoading, setOrderActionLoading] = useState(false);
  const [orderActionError, setOrderActionError] = useState('');

  // Lots popup modal
  const [lotsTarget, setLotsTarget] = useState<{
    productId: string;
    variantId: string;
    productName: string;
    sku: string;
    size: string;
    stock: number;
  } | null>(null);
  const [lotsRows, setLotsRows] = useState<InventoryBatch[]>([]);
  const [lotsLoading, setLotsLoading] = useState(false);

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
    void syncSuppliersFromSupabase().then((list) => {
      setSuppliers(list);
      if (list.length > 0 && !poSupplierId) {
        setPoSupplierId(list[0].id);
        setPoCourier(INBOUND_COURIERS.includes(list[0].inboundCourier) ? list[0].inboundCourier : 'J&T Express');
      }
    });
    void syncProductsFromSupabase().then(setProducts);
    void fetchStockOrdersFromSupabase().then(setStockOrders);
    void fetchStockReceivedFromSupabase().then(setReceivedLogs);
    void fetchAlertSummaryFromSupabase().then(setAlertSummary);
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
    const suggestedQty = Math.max(effectiveThreshold, effectiveThreshold * 3 - Number(variant.stock || 0));

    setActiveTab('orders');
    setShowOrderForm(true);
    if (sup && INBOUND_COURIERS.includes(sup.inboundCourier)) {
      setPoSupplierId(sup.id);
      setPoCourier(sup.inboundCourier);
    }
    setPoLines([{ productId: prod.id, unitCost: '', qtyByVariant: { [variant.id]: suggestedQty } }]);
  }, [searchParams, isOwner, products, suppliers, effectiveThreshold]);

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
          status: getStockStatus(Number(v.stock), effectiveThreshold),
        });
      });
    });

    return rows;
  }, [products, suppliers, effectiveThreshold]);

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

  const handleAddPoLine = () => {
    const firstP = products[0];
    if (!firstP) return;
    setPoLines([...poLines, { productId: firstP.id, unitCost: '', qtyByVariant: {} }]);
  };

  const handleCreateStockOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setPoFormError('');

    const sup = suppliers.find((s) => s.id === poSupplierId);
    if (!sup) {
      setPoFormError('Please select a supplier.');
      return;
    }
    if (!poDateOrdered || !poExpectedArrival || poExpectedArrival < poDateOrdered) {
      setPoFormError('Expected arrival cannot be earlier than the date ordered.');
      return;
    }

    const items: Array<{ productId: string; variantId: string; qty: number; unitCost: number }> = [];
    for (const line of poLines) {
      const p = products.find((pr) => pr.id === line.productId);
      if (!p) continue;
      const lineQtySum = p.variants.reduce((sum, v) => sum + Number(line.qtyByVariant[v.id] || 0), 0);
      const costNum = Number(line.unitCost);
      if (lineQtySum > 0 && (!line.unitCost || Number.isNaN(costNum) || costNum <= 0)) {
        setPoFormError(`Unit cost is required and must be above 0 for ${p.name}.`);
        return;
      }
      for (const v of p.variants) {
        const q = Number(line.qtyByVariant[v.id] || 0);
        if (q > 0) {
          items.push({ productId: p.id, variantId: v.id, qty: q, unitCost: costNum });
        }
      }
    }

    if (items.length === 0) {
      setPoFormError('Please enter a quantity above 0 and a unit cost for at least one product.');
      return;
    }

    setPoSaving(true);
    const res = await createStockOrderRpc({
      supplierId: sup.id,
      courier: poCourier,
      dateOrdered: poDateOrdered,
      expectedArrival: poExpectedArrival,
      status: poInitialStatus,
      notes: poNotes.trim(),
      items,
    });
    setPoSaving(false);

    if ('error' in res) {
      setPoFormError(res.error);
      return;
    }

    const [orders, logs, prods, summary] = await Promise.all([
      fetchStockOrdersFromSupabase(),
      fetchStockReceivedFromSupabase(),
      syncProductsFromSupabase(),
      fetchAlertSummaryFromSupabase(),
    ]);
    setStockOrders(orders);
    setReceivedLogs(logs);
    setProducts(prods);
    setAlertSummary(summary);
    setShowOrderForm(false);
    setPoNotes('');
    setPoLines(products[0] ? [{ productId: products[0].id, unitCost: '', qtyByVariant: {} }] : []);
    showToast(
      poInitialStatus === 'Received now'
        ? `Stock order ${res.orderId} created and received.`
        : `Stock order ${res.orderId} created.`
    );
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

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !receiveTarget) return;
    setOrderActionError('');
    setOrderActionLoading(true);
    const res = await receiveStockOrderRpc(receiveTarget.id, trackingNumber);
    setOrderActionLoading(false);
    if ('error' in res) {
      setOrderActionError(res.error);
      return;
    }
    const [orders, logs, prods, summary] = await Promise.all([
      fetchStockOrdersFromSupabase(),
      fetchStockReceivedFromSupabase(),
      syncProductsFromSupabase(),
      fetchAlertSummaryFromSupabase(),
    ]);
    setStockOrders(orders);
    setReceivedLogs(logs);
    setProducts(prods);
    setAlertSummary(summary);
    if (detailOrder?.id === receiveTarget.id) {
      setDetailOrder(orders.find((o) => o.id === receiveTarget.id) || null);
    }
    showToast(`Marked ${receiveTarget.id} as Received and created lots.`);
    setReceiveTarget(null);
    setTrackingNumber('');
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!isOwner) return;
    setOrderActionError('');
    if (!cancelReason.trim()) {
      setOrderActionError('Please enter a cancellation reason.');
      return;
    }
    setOrderActionLoading(true);
    const res = await cancelStockOrderRpc(orderId, cancelReason);
    setOrderActionLoading(false);
    if ('error' in res) {
      setOrderActionError(res.error);
      return;
    }
    const orders = await fetchStockOrdersFromSupabase();
    setStockOrders(orders);
    if (detailOrder?.id === orderId) {
      setDetailOrder(orders.find((o) => o.id === orderId) || null);
    }
    setCancelReason('');
    showToast(`Stock order ${orderId} cancelled.`);
  };

  const openLotsPopup = async (row: {
    productId: string;
    variantId: string;
    productName: string;
    sku: string;
    size: string;
    stock: number;
  }) => {
    setLotsTarget(row);
    setLotsLoading(true);
    const rows = await fetchBatchesForVariantFromSupabase(row.productId, row.variantId);
    setLotsRows(rows);
    setLotsLoading(false);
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
                    <th className="py-3 px-4 text-right">Lots</th>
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
                          <td data-label="Lots" className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openLotsPopup(row);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#B86544] hover:bg-[#FAF7F2]"
                            >
                              Lots
                            </button>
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
                className="bg-white rounded-2xl border border-[#EBE5DF] p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#221C1A]">New Stock Order</h2>
                    {searchParams.get('restock') && (
                      <p className="text-[11px] text-stone-500 mt-0.5">
                        Suggested qty rule: enough to reach 3× alert threshold ({effectiveThreshold * 3}), at least {effectiveThreshold}. Unit cost is required.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={openAddSupplier}
                    className="text-xs font-semibold text-[#B86544] hover:underline"
                  >
                    + Add Supplier
                  </button>
                </div>

                {poFormError && (
                  <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                    {poFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Supplier *</label>
                    <select
                      required
                      value={poSupplierId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setPoSupplierId(nextId);
                        const sup = suppliers.find((s) => s.id === nextId);
                        if (sup && INBOUND_COURIERS.includes(sup.inboundCourier)) {
                          setPoCourier(sup.inboundCourier);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                    >
                      <option value="">Select Supplier</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Inbound Courier *</label>
                    <select
                      value={poCourier}
                      onChange={(e) => setPoCourier(e.target.value as InboundCourier)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                    >
                      {INBOUND_COURIERS.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Date Ordered *</label>
                    <input
                      type="date"
                      required
                      value={poDateOrdered}
                      onChange={(e) => setPoDateOrdered(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Expected Arrival *</label>
                    <input
                      type="date"
                      required
                      min={poDateOrdered}
                      value={poExpectedArrival}
                      onChange={(e) => setPoExpectedArrival(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Status on Create</label>
                    <select
                      value={poInitialStatus}
                      onChange={(e) => setPoInitialStatus(e.target.value as 'Draft' | 'Ordered' | 'Received now')}
                      className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                    >
                      <option value="Draft">Draft</option>
                      <option value="Ordered">Ordered</option>
                      <option value="Received now">Received now</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold uppercase text-stone-400">Products, Unit Cost &amp; Quantities by Size</label>
                    <button
                      type="button"
                      onClick={handleAddPoLine}
                      className="text-xs font-semibold text-[#B86544] hover:underline"
                    >
                      + Add another product
                    </button>
                  </div>
                  {poLines.map((line, idx) => {
                    const selectedProd = products.find((p) => p.id === line.productId) || products[0];
                    return (
                      <div key={idx} className="p-3.5 rounded-xl border border-[#EBE5DF] bg-[#FAF7F2]/50 space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                          <div className="sm:col-span-7">
                            <label className="block text-[10px] font-semibold text-stone-500 mb-1">Product *</label>
                            <select
                              value={line.productId}
                              onChange={(e) => {
                                const next = [...poLines];
                                next[idx] = { productId: e.target.value, unitCost: line.unitCost, qtyByVariant: {} };
                                setPoLines(next);
                              }}
                              className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                            >
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>{p.name}</option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[10px] font-semibold text-stone-500 mb-1">Unit Cost (₱) *</label>
                            <input
                              type="number"
                              min={0.01}
                              step="0.01"
                              required
                              placeholder="e.g. 1000"
                              value={line.unitCost}
                              onChange={(e) => {
                                const next = [...poLines];
                                next[idx].unitCost = e.target.value;
                                setPoLines(next);
                              }}
                              className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
                            />
                          </div>
                          <div className="sm:col-span-1 text-right">
                            {poLines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setPoLines(poLines.filter((_, i) => i !== idx))}
                                className="text-xs text-red-500 hover:underline py-2"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {(selectedProd?.variants || []).map((v) => (
                            <div
                              key={v.id}
                              className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-[#EBE5DF]"
                            >
                              <span className="text-[11px] font-medium text-stone-600">{v.label}</span>
                              <input
                                type="number"
                                min={0}
                                placeholder="0"
                                value={line.qtyByVariant[v.id] || ''}
                                onChange={(e) => {
                                  const next = [...poLines];
                                  next[idx].qtyByVariant = {
                                    ...next[idx].qtyByVariant,
                                    [v.id]: Math.max(0, Number(e.target.value)),
                                  };
                                  setPoLines(next);
                                }}
                                className="w-16 px-2 py-1 rounded border border-[#EBE5DF] text-xs text-center"
                              />
                            </div>
                          ))}
                        </div>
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
                    disabled={poSaving}
                    className="px-5 py-2.5 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {poSaving ? 'Saving...' : 'Save Stock Order'}
                  </button>
                </div>
              </form>
            )}

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-hidden">
              <table className="responsive-table text-left">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">PO ID</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Items</th>
                    <th className="py-3 px-4">Total Qty</th>
                    <th className="py-3 px-4">Date Ordered</th>
                    <th className="py-3 px-4">Expected Arrival</th>
                    <th className="py-3 px-4">Courier</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {stockOrders.map((po) => {
                    const totalQty = po.items.reduce((s, i) => s + i.qty, 0);
                    const displayStatus = getDisplayStockOrderStatus(po);
                    return (
                      <tr key={po.id} className="hover:bg-[#FAF7F2]/60">
                        <td data-label="PO ID" className="py-3 px-4 font-mono font-bold text-[#221C1A]">{po.id}</td>
                        <td data-label="Supplier" className="py-3 px-4">{po.supplierName}</td>
                        <td data-label="Items" className="py-3 px-4">{po.items.length}</td>
                        <td data-label="Total Qty" className="py-3 px-4 font-semibold">{totalQty}</td>
                        <td data-label="Date Ordered" className="py-3 px-4">{po.dateOrdered}</td>
                        <td data-label="Expected Arrival" className="py-3 px-4">{po.expectedArrival}</td>
                        <td data-label="Courier" className="py-3 px-4">{po.courier}</td>
                        <td data-label="Status" className="py-3 px-4">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              displayStatus === 'Received'
                                ? 'bg-emerald-100 text-emerald-700'
                                : displayStatus === 'Delayed'
                                ? 'bg-red-100 text-red-700'
                                : displayStatus === 'Cancelled'
                                ? 'bg-stone-100 text-stone-600'
                                : displayStatus === 'Draft'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-blue-100 text-blue-700'
                            }`}
                          >
                            {displayStatus}
                          </span>
                        </td>
                        <td data-label="Action" className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setOrderActionError('');
                              setCancelReason('');
                              setDetailOrder(po);
                            }}
                            className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#B86544] hover:bg-[#FAF7F2]"
                          >
                            Details
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {stockOrders.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-stone-400">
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

            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-hidden">
              <table className="responsive-table text-left">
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
                      <td data-label="Date Received" className="py-3 px-4">{log.dateReceived}</td>
                      <td data-label="Product" className="py-3 px-4 font-semibold text-[#221C1A]">{log.productName}</td>
                      <td data-label="Size" className="py-3 px-4">{log.size}</td>
                      <td data-label="Supplier" className="py-3 px-4">{log.supplierName}</td>
                      <td data-label="Courier" className="py-3 px-4">{log.courier}</td>
                      <td data-label="Tracking #" className="py-3 px-4 font-mono">{log.trackingNumber}</td>
                      <td data-label="Qty Received" className="py-3 px-4 font-bold text-emerald-700">+{log.qtyReceived}</td>
                      <td data-label="Reference" className="py-3 px-4 font-mono">{log.referencePoId}</td>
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

      {/* Stock Order Details Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 sm:p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#221C1A] font-mono">{detailOrder.id}</h3>
                <p className="text-xs text-stone-500">
                  {detailOrder.supplierName} · {detailOrder.courier} · Ordered {detailOrder.dateOrdered} (Expected {detailOrder.expectedArrival})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold"
              >
                Close
              </button>
            </div>

            {orderActionError && (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {orderActionError}
              </div>
            )}

            <div className="bg-[#FAF7F2] rounded-xl border border-[#EBE5DF] p-3">
              <table className="responsive-table text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[10px] font-bold uppercase text-stone-400">
                    <th className="py-2 px-2">Product</th>
                    <th className="py-2 px-2">Variant</th>
                    <th className="py-2 px-2">Qty</th>
                    <th className="py-2 px-2">Unit Cost</th>
                    <th className="py-2 px-2 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBE5DF]">
                  {detailOrder.items.map((it, idx) => (
                    <tr key={it.id || idx}>
                      <td data-label="Product" className="py-2 px-2 font-semibold text-[#221C1A]">{it.productName}</td>
                      <td data-label="Variant" className="py-2 px-2 text-stone-600">{it.variantLabel}</td>
                      <td data-label="Qty" className="py-2 px-2">{it.qty}</td>
                      <td data-label="Unit Cost" className="py-2 px-2">₱{Number(it.unitCost || 0).toFixed(2)}</td>
                      <td data-label="Line Total" className="py-2 px-2 text-right font-semibold">
                        ₱{(Number(it.qty || 0) * Number(it.unitCost || 0)).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-end pt-2 border-t border-[#EBE5DF] mt-2 text-xs font-bold text-[#221C1A]">
                Order Total: ₱
                {detailOrder.items
                  .reduce((s, it) => s + Number(it.qty || 0) * Number(it.unitCost || 0), 0)
                  .toFixed(2)}
              </div>
            </div>

            {isOwner && detailOrder.status === 'Ordered' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={orderActionLoading}
                  onClick={() => setReceiveTarget(detailOrder)}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold disabled:opacity-60"
                >
                  Receive all
                </button>
              </div>
            )}

            {isOwner && (detailOrder.status === 'Draft' || detailOrder.status === 'Ordered') && (
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  placeholder="Cancellation reason (required)..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                />
                <button
                  type="button"
                  disabled={orderActionLoading}
                  onClick={() => void handleCancelOrder(detailOrder.id)}
                  className="px-4 py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold disabled:opacity-60"
                >
                  Cancel order
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Status History</p>
              {(detailOrder.history || []).length === 0 ? (
                <p className="text-xs text-stone-400">No history entries recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {(detailOrder.history || []).map((h) => (
                    <div
                      key={h.id}
                      className="flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F2] px-3 py-2 rounded-lg border border-[#EBE5DF] text-[11px]"
                    >
                      <div>
                        <span className="font-bold uppercase text-[#221C1A]">{h.action}</span>
                        <span className="text-stone-500 ml-2">by {h.actorEmail} ({h.actorRole})</span>
                        {h.note && <span className="text-stone-600 ml-2">— {h.note}</span>}
                      </div>
                      <span className="text-stone-400">{h.createdAt.split('T')[0]}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lots Popup Modal */}
      {lotsTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 sm:p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#221C1A]">{lotsTarget.productName}</h3>
                <p className="text-xs text-stone-500">
                  SKU: <span className="font-mono">{lotsTarget.sku}</span> · Size/Color: {lotsTarget.size}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLotsTarget(null)}
                className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold"
              >
                Close
              </button>
            </div>

            <p className="text-xs text-stone-600 bg-[#FAF7F2] px-3 py-2 rounded-xl border border-[#EBE5DF]">
              Sales take from the oldest lot first, and cancelled orders return units to the original lot. Received lot unit costs are locked.
            </p>

            {(() => {
              const openLots = lotsRows.filter((b) => b.remainingQty > 0).length;
              const unitsInLots = lotsRows.reduce((s, b) => s + Number(b.remainingQty || 0), 0);
              const totalVal = lotsRows.reduce(
                (s, b) => s + Number(b.remainingQty || 0) * Number(b.unitCost || 0),
                0
              );
              const firstOpenIdx = lotsRows.findIndex((b) => b.remainingQty > 0);
              return (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="bg-[#FAF7F2] rounded-xl border border-[#EBE5DF] p-3">
                      <p className="text-[10px] font-bold uppercase text-stone-400">Open Lots</p>
                      <p className="text-base font-bold text-[#221C1A]">{openLots}</p>
                    </div>
                    <div className="bg-[#FAF7F2] rounded-xl border border-[#EBE5DF] p-3">
                      <p className="text-[10px] font-bold uppercase text-stone-400">Units in Lots</p>
                      <p className="text-base font-bold text-[#221C1A]">{unitsInLots}</p>
                    </div>
                    <div className="bg-[#FAF7F2] rounded-xl border border-[#EBE5DF] p-3">
                      <p className="text-[10px] font-bold uppercase text-stone-400">Value</p>
                      <p className="text-base font-bold text-[#221C1A]">₱{totalVal.toFixed(2)}</p>
                    </div>
                  </div>

                  {lotsLoading ? (
                    <p className="text-xs text-stone-400 py-4 text-center">Loading lots...</p>
                  ) : (
                    <table className="responsive-table text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#EBE5DF] text-[10px] font-bold uppercase text-stone-400">
                          <th className="py-2 px-2">Lot / Reference</th>
                          <th className="py-2 px-2">Received</th>
                          <th className="py-2 px-2">Source</th>
                          <th className="py-2 px-2">Remaining / Received</th>
                          <th className="py-2 px-2 text-right">Unit Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {lotsRows.map((b, idx) => (
                          <tr key={b.id}>
                            <td data-label="Lot / Ref" className="py-2 px-2 font-mono font-semibold text-[#221C1A]">
                              {b.batchCode}
                              {idx === firstOpenIdx && (
                                <span className="ml-2 px-2 py-0.5 rounded-full bg-[#B86544]/10 text-[#B86544] font-sans font-bold text-[10px]">
                                  Next out
                                </span>
                              )}
                            </td>
                            <td data-label="Received" className="py-2 px-2 text-stone-600">{b.dateReceived}</td>
                            <td data-label="Source" className="py-2 px-2 text-stone-600">{b.source || 'Opening'}</td>
                            <td data-label="Remaining" className="py-2 px-2 font-bold text-[#221C1A]">
                              {b.remainingQty} / {b.initialQty}
                            </td>
                            <td data-label="Unit Cost" className="py-2 px-2 text-right text-stone-600">
                              ₱{Number(b.unitCost || 0).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        {lotsRows.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-stone-400">
                              No lots found for this variant.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </>
              );
            })()}
          </div>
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
              This will create one lot per item and update variant stock in a single database transaction.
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
                disabled={orderActionLoading}
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold disabled:opacity-60"
              >
                {orderActionLoading ? 'Receiving...' : 'Confirm Received'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}

export default InventoryManagement;
