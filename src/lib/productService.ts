import { mockProducts, mockOrders, Product, ProductVariant } from './mockData';
import { logActivity } from './activityService';
import { supabase } from './supabase';

export interface ManagedVariant extends ProductVariant {
  sku: string;
}

export interface ManagedProduct extends Omit<Product, 'variants'> {
  costPrice: number;
  status: 'Active' | 'Inactive';
  supplierId?: string;
  createdAt: string;
  variants: ManagedVariant[];
}

const STORAGE_KEY = 'strand_products';
const SYNCED_FLAG_KEY = 'strand_products_synced_supabase';

function migrateProduct(p: Product, index: number): ManagedProduct {
  const base = mockProducts.find((m) => m.id === p.id);
  const existingVariants = Array.isArray(p.variants) ? p.variants : [];
  const migratedVariants: ManagedVariant[] =
    existingVariants.length > 0
      ? existingVariants.map((v, vIdx) => ({
          ...v,
          sku: (v as ManagedVariant).sku || (vIdx === 0 ? p.sku : `${p.sku}-${vIdx + 1}`),
        }))
      : [
          {
            id: 'v1',
            label: p.weight || 'Standard',
            price: p.price,
            stock: p.stock,
            sku: p.sku,
          },
        ];

  const totalStock = migratedVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
  const startingPrice =
    migratedVariants.length > 0
      ? Math.min(...migratedVariants.map((v) => Number(v.price || 0)))
      : p.price;

  const isBaseRealImage = Boolean(
    base?.images?.length &&
      !base.images[0].includes('placehold.co') &&
      !base.images[0].includes('placeholder.svg')
  );
  const isCurrentCustomUpload = Boolean(
    p.images?.length &&
      p.images[0] &&
      (p.images[0].startsWith('data:image/') ||
        (p.images[0].startsWith('https://') && !p.images[0].includes('placehold')))
  );
  const resolvedImages = (
    isBaseRealImage && !isCurrentCustomUpload
      ? base!.images
      : p.images?.length
        ? p.images
        : base?.images || ['/products/placeholder.svg']
  ).map((img) => (!img || img.includes('placehold.co') ? '/products/placeholder.svg' : img));

  return {
    ...p,
    brand: p.brand || base?.brand,
    description: p.description || base?.description || '',
    ingredients: p.ingredients ?? base?.ingredients,
    images: resolvedImages,
    price: startingPrice,
    stock: totalStock,
    hasVariants: migratedVariants.length > 1 || Boolean(p.hasVariants),
    costPrice: (p as ManagedProduct).costPrice ?? 0,
    status: (p as ManagedProduct).status ?? 'Active',
    createdAt:
      (p as ManagedProduct).createdAt ??
      new Date(Date.now() - (mockProducts.length - index) * 86400000).toISOString(),
    variants: migratedVariants,
  };
}

const REMOVED_SEED_IDS = new Set(['prod-042', 'prod-045']);

export function getProducts(): ManagedProduct[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const migrated = mockProducts.map((p, i) => migrateProduct(p, i));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
    const parsed = (JSON.parse(raw) as ManagedProduct[])
      .filter((p) => !REMOVED_SEED_IDS.has(p.id))
      .map((p, i) => migrateProduct(p, i));

    const RESTOCK_KEY = 'strand_restock_v1';
    const needsRestock = !localStorage.getItem(RESTOCK_KEY);
    const restockedParsed = needsRestock
      ? parsed.map((p) => {
          const updatedVariants = p.variants.map((v) =>
            Number(v.stock || 0) <= 0 ? { ...v, stock: 15 } : v
          );
          const total = updatedVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
          return { ...p, variants: updatedVariants, stock: total };
        })
      : parsed;
    if (needsRestock) {
      localStorage.setItem(RESTOCK_KEY, new Date().toISOString());
    }
    const finalList = restockedParsed.map((p, i) => migrateProduct(p, i));
    const serialized = JSON.stringify(finalList);
    if (serialized !== raw) {
      localStorage.setItem(STORAGE_KEY, serialized);
    }
    return finalList;
  } catch {
    return mockProducts.map((p, i) => migrateProduct(p, i));
  }
}

function mapSupabaseRowToProduct(row: any, index: number): ManagedProduct {
  const base = mockProducts.find((m) => m.id === row.id);
  const rawVariants = Array.isArray(row.variants) ? row.variants : [];
  const rawImages = Array.isArray(row.images) ? row.images : [];
  const product: Product = {
    id: String(row.id),
    name: String(row.name || ''),
    brand: row.brand || base?.brand,
    description: String(row.description || ''),
    ingredients: row.ingredients ?? base?.ingredients,
    category: (row.category || 'Shampoo') as Product['category'],
    price: Number(row.price || 0),
    sku: String(row.sku || ''),
    weight: String(row.weight || 'Standard'),
    images: rawImages,
    stock: Number(row.stock || 0),
    hasVariants: Boolean(row.has_variants),
    variants: rawVariants,
  };
  const migrated = migrateProduct(product, index);
  const rawStatus = String(row.status || 'active').trim().toLowerCase();
  return {
    ...migrated,
    supplierId: row.supplier_id ? String(row.supplier_id) : migrated.supplierId,
    status: rawStatus === 'inactive' ? 'Inactive' : 'Active',
    createdAt: row.created_at || migrated.createdAt,
  };
}

let inFlightSync: Promise<ManagedProduct[]> | null = null;

export async function syncProductsFromSupabase(): Promise<ManagedProduct[]> {
  if (!supabase) return getProducts();
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async () => {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('id, name, description, category, price, sku, weight, images, stock, has_variants, variants, created_at, status, supplier_id')
        .order('created_at', { ascending: false });

      if (error || !Array.isArray(data)) {
        if (error) console.warn('[productService] Supabase fetch failed:', error.message);
        return getProducts();
      }

      const mapped = data.map((row, idx) => mapSupabaseRowToProduct(row, idx));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(mapped));
      localStorage.setItem(SYNCED_FLAG_KEY, String(Date.now()));
      window.dispatchEvent(new Event('storage'));
      return mapped;
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}

export function hasSyncedProducts(): boolean {
  return Boolean(localStorage.getItem(SYNCED_FLAG_KEY));
}

export function getProductById(id: string): ManagedProduct | undefined {
  return getProducts().find((p) => p.id === id);
}

export function saveAllProducts(products: ManagedProduct[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(products));
}

export function saveProduct(product: ManagedProduct): ManagedProduct[] {
  const products = getProducts();
  const totalStock = product.variants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
  const startingPrice =
    product.variants.length > 0
      ? Math.min(...product.variants.map((v) => Number(v.price || 0)))
      : product.price;

  const normalized: ManagedProduct = {
    ...product,
    price: startingPrice,
    stock: totalStock,
    sku: product.variants[0]?.sku || product.sku,
    hasVariants: product.variants.length > 1,
  };

  const exists = products.some((p) => p.id === normalized.id);
  const updated = exists
    ? products.map((p) => (p.id === normalized.id ? normalized : p))
    : [normalized, ...products];

  saveAllProducts(updated);

  // Sync to Supabase public.products in background so database stays up to date
  if (supabase) {
    void supabase
      .from('products')
      .upsert(
        {
          id: normalized.id,
          name: normalized.name,
          description: normalized.description || '',
          category: normalized.category,
          price: normalized.price,
          sku: normalized.sku,
          weight: normalized.weight || 'Standard',
          images: normalized.images,
          stock: normalized.stock,
          has_variants: normalized.hasVariants,
          variants: normalized.variants,
          supplier_id: normalized.supplierId || null,
          status: normalized.status === 'Inactive' ? 'inactive' : 'active',
          created_at: normalized.createdAt,
        },
        { onConflict: 'id' }
      )
      .then(({ error }) => {
        if (error) console.warn('[productService] Supabase upsert failed:', error.message);
      });
  }

  logActivity({
    module: 'Product',
    action: `${exists ? 'Edited' : 'Added'} product ${normalized.name}`,
    result: 'Success',
  });
  return updated;
}

export function hasProductHistory(productId: string): boolean {
  return mockOrders.some((o) => o.items.some((item) => item.productId === productId));
}

export function deleteOrDeactivateProduct(id: string): {
  products: ManagedProduct[];
  action: 'deleted' | 'deactivated';
} {
  const products = getProducts();
  const target = products.find((p) => p.id === id);
  if (!target) return { products, action: 'deleted' };

  const totalStock = target.variants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
  if (totalStock > 0 || hasProductHistory(id)) {
    const updated = products.map((p) =>
      p.id === id ? { ...p, status: 'Inactive' as const } : p
    );
    saveAllProducts(updated);
    if (supabase) {
      void supabase
        .from('products')
        .update({ status: 'inactive' })
        .eq('id', id)
        .then(({ error }) => {
          if (error) console.warn('[productService] Supabase deactivate failed:', error.message);
        });
    }
    return { products: updated, action: 'deactivated' };
  }

  const updated = products.filter((p) => p.id !== id);
  saveAllProducts(updated);
  if (supabase) {
    void supabase
      .from('products')
      .delete()
      .eq('id', id)
      .then(({ error }) => {
        if (error) console.warn('[productService] Supabase delete failed:', error.message);
      });
  }
  return { products: updated, action: 'deleted' };
}

export function isSkuUnique(sku: string, excludeProductId?: string): boolean {
  const normalized = sku.trim().toLowerCase();
  if (!normalized) return false;
  const products = getProducts();
  for (const p of products) {
    if (p.id === excludeProductId) continue;
    if (p.variants.some((v) => v.sku.trim().toLowerCase() === normalized)) {
      return false;
    }
  }
  return true;
}
