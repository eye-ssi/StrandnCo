import { useState, useMemo, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Navbar } from '@/components/Navbar';
import { Product, ProductVariant } from '@/lib/mockData';
import { getProducts, syncProductsFromSupabase } from '@/lib/productService';
import { useCart } from '@/context/CartContext';
import { JacohLogo } from '@/components/JacohLogo';
import { getBrandBySlug } from '@/lib/brands';
import { getReviews } from '@/lib/feedbackService';

const CATEGORIES = ['All', 'Shampoo', 'Conditioner', 'Oils', 'Styling', 'Tools'] as const;
const PRODUCTS_PER_PAGE = 16;
type SortOption = 'featured' | 'newest' | 'top-rated' | 'price-asc' | 'price-desc';

export function ShopHome() {
  const [searchParams, setSearchParams] = useSearchParams();
  const categoryParam = searchParams.get('cat');
  const queryParam = searchParams.get('q') || '';
  const brandParam = searchParams.get('brand') || '';
  const sortParam = (searchParams.get('sort') as SortOption) || 'featured';
  const pageParam = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const activeBrand = brandParam ? getBrandBySlug(brandParam) : undefined;

  const [activeTab, setActiveTab] = useState<string>(categoryParam || 'All');
  const [addedId, setAddedId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>(sortParam);
  const [concern, setConcern] = useState<string>('All');
  const [variantModalProduct, setVariantModalProduct] = useState<Product | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [productsTick, setProductsTick] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const prevFilterKeyRef = useRef<string | null>(null);

  const { addToCart, items: cartItems } = useCart();

  // Fetch live products from Supabase on mount, auto-refresh every 5s and on storage changes
  useEffect(() => {
    const refresh = () => setProductsTick((t) => t + 1);
    void syncProductsFromSupabase().then(refresh);
    const interval = setInterval(refresh, 5000);
    window.addEventListener('storage', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Sync category and sort params
  useEffect(() => {
    if (categoryParam) {
      setActiveTab(categoryParam);
    } else {
      setActiveTab('All');
    }
  }, [categoryParam]);

  useEffect(() => {
    setSortBy(sortParam);
  }, [sortParam]);

  // Smooth blur-out / blur-in when changing category, sort, or brand
  useEffect(() => {
    const key = `${activeTab}|${sortBy}|${brandParam}`;
    if (prevFilterKeyRef.current === null) {
      prevFilterKeyRef.current = key;
      return;
    }
    if (prevFilterKeyRef.current === key) return;
    prevFilterKeyRef.current = key;
    setIsTransitioning(true);
    const timer = window.setTimeout(() => setIsTransitioning(false), 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, sortBy, brandParam]);

  const handleTabChange = (tab: string) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    if (tab === 'All') {
      next.delete('cat');
    } else {
      next.set('cat', tab);
    }
    setSearchParams(next);
  };

  const handlePageChange = (newPage: number) => {
    const next = new URLSearchParams(searchParams);
    if (newPage <= 1) {
      next.delete('page');
    } else {
      next.set('page', String(newPage));
    }
    setSearchParams(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSortChange = (nextSort: SortOption) => {
    setSortBy(nextSort);
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    if (nextSort === 'featured') {
      next.delete('sort');
    } else {
      next.set('sort', nextSort);
    }
    setSearchParams(next);
  };

  const CONCERN_KEYWORDS: Record<string, string[]> = {
    'Hair Fall': ['growth', 'fall', 'thinning', 'ginger', 'rosemary', 'castor', 'root'],
    'Frizz Control': ['frizz', 'smooth', 'keratin', 'humidity', 'sleek', 'gloss', 'dream coat'],
    'Dry & Damaged': ['repair', 'moisture', 'hydrate', 'dry', 'damaged', 'argan', 'coconut', 'olaplex'],
    'Curly Hair': ['curl', 'shea', 'bounce', 'wave', 'sea salt'],
    'Scalp Care': ['scalp', 'tea tree', 'dandruff', 'massager', 'exfoliate'],
  };

  const filteredProducts = useMemo(() => {
    const list = getProducts().filter((product) => {
      if (product.status === 'Inactive') return false;
      const matchCategory = activeTab === 'All' || product.category === activeTab;
      const matchQuery =
        !queryParam ||
        product.name.toLowerCase().includes(queryParam.toLowerCase()) ||
        product.description.toLowerCase().includes(queryParam.toLowerCase()) ||
        product.category.toLowerCase().includes(queryParam.toLowerCase());
      const haystack = `${product.name} ${product.description}`.toLowerCase();
      const matchConcern =
        concern === 'All' ||
        (CONCERN_KEYWORDS[concern] || []).some((kw) => haystack.includes(kw));
      const productBrand = ((product as any).brand || '').toLowerCase();
      const matchBrand =
        !activeBrand ||
        !activeBrand.slug ||
        productBrand === activeBrand.name.toLowerCase();
      return matchCategory && matchQuery && matchConcern && matchBrand;
    });

    if (sortBy === 'newest') {
      return [...list].sort((a, b) => {
        const timeA = new Date(a.createdAt || 0).getTime();
        const timeB = new Date(b.createdAt || 0).getTime();
        if (timeB !== timeA) return timeB - timeA;
        return b.id.localeCompare(a.id);
      });
    }
    if (sortBy === 'top-rated') {
      const reviews = getReviews();
      const ratingMap = new Map<string, { sum: number; count: number }>();
      for (const r of reviews) {
        const key = (r.product || '').toLowerCase();
        const cur = ratingMap.get(key) || { sum: 0, count: 0 };
        cur.sum += Number(r.rating || 0);
        cur.count += 1;
        ratingMap.set(key, cur);
      }
      return [...list].sort((a, b) => {
        const ra = ratingMap.get(a.name.toLowerCase());
        const rb = ratingMap.get(b.name.toLowerCase());
        const avgA = ra && ra.count > 0 ? ra.sum / ra.count : 0;
        const avgB = rb && rb.count > 0 ? rb.sum / rb.count : 0;
        if (avgB !== avgA) return avgB - avgA;
        const countA = ra?.count || 0;
        const countB = rb?.count || 0;
        if (countB !== countA) return countB - countA;
        return Number(b.stock || 0) - Number(a.stock || 0);
      });
    }
    if (sortBy === 'price-asc') {
      return [...list].sort((a, b) => a.price - b.price);
    }
    if (sortBy === 'price-desc') {
      return [...list].sort((a, b) => b.price - a.price);
    }
    return list;
  }, [activeTab, queryParam, concern, sortBy, brandParam, activeBrand, productsTick]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE));
  const currentPage = Math.min(pageParam, totalPages);
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * PRODUCTS_PER_PAGE;
    return filteredProducts.slice(start, start + PRODUCTS_PER_PAGE);
  }, [filteredProducts, currentPage]);

  const handleAdd = (product: Product, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const options: ProductVariant[] =
      product.variants.length > 0
        ? product.variants
        : [
            {
              id: 'default',
              label: product.weight || 'One size',
              price: product.price,
              stock: Math.max(1, product.stock),
            },
          ];
    setVariantModalProduct({ ...product, variants: options });
    setSelectedVariant(options[0]);
  };

  const handleConfirmVariantAdd = () => {
    if (!variantModalProduct || !selectedVariant) return;
    if (selectedVariant.stock <= 0) return;
    const inCartQty =
      cartItems.find(
        (i) => i.productId === variantModalProduct.id && i.variantId === selectedVariant.id
      )?.quantity || 0;
    if (inCartQty >= selectedVariant.stock) return;
    addToCart(variantModalProduct, selectedVariant, 1);
    setAddedId(variantModalProduct.id);
    setVariantModalProduct(null);
    setSelectedVariant(null);
    setTimeout(() => setAddedId(null), 1200);
  };

  const handleNewsletterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newsletterEmail) {
      setSubscribed(true);
      setTimeout(() => setSubscribed(false), 3000);
      setNewsletterEmail('');
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
      <Navbar />

      {/* ─── Hero Section (matching screenshot 1) ─── */}
      <section className="bg-[#FAF7F2] pt-6 pb-8 sm:pt-12 sm:pb-16 px-4 sm:px-6 lg:px-8 border-b border-[#EBE5DF]">
        <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-12 items-center">
          
          {/* Left: Editorial Headline */}
          <div>
            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-serif font-bold text-[#221C1A] tracking-tight leading-[1.08]">
              Hair care that <br />
              <span className="text-[#B86544] font-serif italic font-normal">earns its place</span> <br />
              on your shelf.
            </h1>
            <p className="mt-6 text-sm sm:text-base text-stone-600 max-w-md font-sans leading-relaxed">
              Curated formulas with honest ingredients. Nothing extra, nothing missing.
            </p>
          </div>

          {/* Right: Large JACOH Emblem & Wordmark (Transparent Background) */}
          <div className="flex items-center justify-center py-2 sm:py-6">
            <div className="flex flex-col items-center justify-center text-center">
              <img
                src="/jacoh-logo.png"
                alt="JACOH CORP"
                className="max-h-36 sm:max-h-64 object-contain"
              />
            </div>
          </div>

        </div>
      </section>

      {/* ─── Category Filter Tabs (matching screenshot 2) ─── */}
      <div className="bg-[#FAF7F2] sticky top-16 sm:top-20 z-30 border-b border-[#EBE5DF] px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-4">
          <div className="flex space-x-6 sm:space-x-8 overflow-x-auto overflow-y-hidden scrollbar-none">
            {CATEGORIES.map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => handleTabChange(tab)}
                  className={`text-sm py-3.5 border-b-2 transition-all whitespace-nowrap -mb-[1px] ${
                    isActive
                      ? 'text-[#221C1A] font-semibold border-[#B86544]'
                      : 'text-stone-500 hover:text-stone-800 font-medium border-transparent'
                  }`}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-4 pb-2.5 sm:py-2 flex-shrink-0">
            {queryParam && (
              <div className="flex items-center gap-2 text-xs text-stone-500">
                <span>Search: &quot;{queryParam}&quot;</span>
                <button
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    next.delete('q');
                    next.delete('page');
                    setSearchParams(next);
                  }}
                  className="text-stone-400 hover:text-stone-700"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <label
                htmlFor="shop-sort-select"
                className="text-xs font-bold text-[#221C1A] whitespace-nowrap"
              >
                Sort:
              </label>
              <select
                id="shop-sort-select"
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as SortOption)}
                className="px-3 py-1.5 rounded-lg border border-[#EBE5DF] bg-white text-xs text-[#221C1A] focus:outline-none focus:ring-1 focus:ring-[#B86544] cursor-pointer"
              >
                <option value="featured">Featured</option>
                <option value="newest">Newest</option>
                <option value="top-rated">Top Rated</option>
                <option value="price-asc">Price: Low to High</option>
                <option value="price-desc">Price: High to Low</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Product Cards Grid (matching screenshots 2, 3, 4) ─── */}
      <main
        className={`flex-1 max-w-7xl mx-auto w-full px-3 sm:px-6 lg:px-8 py-6 sm:py-10 transition-all duration-200 ease-out ${
          isTransitioning ? 'opacity-30 blur-[4px] scale-[0.995]' : 'opacity-100 blur-0 scale-100'
        }`}
      >
        {filteredProducts.length === 0 ? (
          <div className="text-center py-24 bg-white rounded-2xl border border-[#EBE5DF] p-8">
            <h3 className="mt-3 text-lg font-bold text-[#221C1A]">No products found</h3>
            <p className="text-xs text-stone-500 mt-1">Try viewing all categories or resetting search</p>
            <button
              onClick={() => handleTabChange('All')}
              className="mt-4 px-4 py-2 bg-[#B86544] text-white text-xs font-semibold rounded-lg"
            >
              Reset to All Products
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
              {paginatedProducts.map((product) => {
              return (
                <div
                  key={product.id}
                  className="group bg-white rounded-xl border border-[#EBE5DF] p-3 sm:p-4 flex flex-col justify-between hover:shadow-md transition-all duration-200"
                >
                  <Link to={`/product/${product.id}`} className="block">
                    {/* Clean white photo canvas */}
                    <div className="relative aspect-square w-full rounded-lg bg-white overflow-hidden flex items-center justify-center p-1.5 sm:p-2">
                      <img
                        src={product.images[0] || '/products/placeholder.svg'}
                        alt={product.name}
                        className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                        onError={(e) => {
                          if (!e.currentTarget.src.endsWith('/products/placeholder.svg')) {
                            e.currentTarget.src = '/products/placeholder.svg';
                          }
                        }}
                      />
                    </div>

                    {/* Metadata */}
                    <div className="mt-2.5 sm:mt-4">
                      <p className="text-[9px] sm:text-[10px] font-bold tracking-widest text-stone-400 uppercase truncate">
                        {product.category}
                      </p>
                      <h3 className="text-xs sm:text-sm font-bold text-[#1C1917] mt-1 line-clamp-2 sm:line-clamp-1 group-hover:text-[#B86544] transition-colors">
                        {product.name}
                      </h3>
                      <p className="text-[11px] sm:text-xs text-stone-400 mt-0.5 truncate">
                        {product.weight}
                      </p>
                      <p className={`text-[10px] sm:text-[11px] font-semibold mt-1 ${product.stock <= 0 ? 'text-red-600' : 'text-stone-500'}`}>
                        {product.stock <= 0 ? 'Out of Stock' : `${product.stock} in stock`}
                      </p>
                    </div>
                  </Link>

                  {/* Price & Add Button */}
                  <div className="mt-3 sm:mt-4 pt-2.5 sm:pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-t border-stone-100">
                    <div className="text-[11px] sm:text-xs text-stone-500">
                      {product.hasVariants && <span>From </span>}
                      <span className="text-xs sm:text-sm font-bold text-[#1C1917]">
                        ₱{product.price.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>

                    <button
                      onClick={(e) => handleAdd(product, e)}
                      disabled={product.stock <= 0}
                      className={`w-full sm:w-auto justify-center border rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium flex items-center gap-1.5 transition-all ${
                        product.stock <= 0
                          ? 'border-stone-200 text-stone-400 bg-stone-50 cursor-not-allowed'
                          : addedId === product.id
                            ? 'border-emerald-400 bg-[#FAF2EF] text-emerald-700'
                            : 'border-[#C88A75] text-[#A25034] hover:bg-[#FAF2EF] active:scale-95'
                      }`}
                    >
                      {product.stock <= 0 ? (
                        <>Out of Stock</>
                      ) : addedId === product.id ? (
                        <>✓ Added</>
                      ) : (
                        <>
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                          </svg>
                          Add
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
            </div>

            {/* Pagination Controls */}
            <nav
              aria-label="Product pagination"
              className="mt-10 flex flex-wrap items-center justify-center gap-2"
            >
              <button
                type="button"
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage <= 1}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#EBE5DF] bg-white text-[#221C1A] hover:border-[#B86544] hover:text-[#B86544] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:border-[#EBE5DF] disabled:hover:text-[#221C1A] transition-colors"
              >
                Previous
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => {
                const isActive = pageNum === currentPage;
                return (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => handlePageChange(pageNum)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`min-w-[36px] px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      isActive
                        ? 'bg-[#B86544] border-[#B86544] text-white'
                        : 'bg-white border-[#EBE5DF] text-[#221C1A] hover:border-[#B86544] hover:text-[#B86544]'
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage >= totalPages}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#EBE5DF] bg-white text-[#221C1A] hover:border-[#B86544] hover:text-[#B86544] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:border-[#EBE5DF] disabled:hover:text-[#221C1A] transition-colors"
              >
                Next
              </button>
            </nav>
          </>
        )}
      </main>

      {/* ─── Footer (matching screenshot 4) ─── */}
      <footer className="mt-auto bg-[#1F1816] text-[#E8DFD8] border-t border-stone-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
            
            {/* Col 1: Brand & Tagline */}
            <div className="space-y-4">
              <div className="inline-block">
                <JacohLogo size={32} textColor="text-white" showSubtitle={true} />
              </div>
              <p className="text-xs text-stone-400 pt-1">
                Independent beauty. Est. 2019.
              </p>
            </div>

            {/* Col 2: SHOP links */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-widest text-stone-400 mb-4">
                SHOP
              </h4>
              <ul className="space-y-2.5 text-xs text-stone-300">
                {CATEGORIES.slice(1).map((c) => (
                  <li key={c}>
                    <button
                      onClick={() => handleTabChange(c)}
                      className="hover:text-white transition-colors"
                    >
                      {c}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Col 3: STAY IN TOUCH newsletter */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-widest text-stone-400 mb-4">
                STAY IN TOUCH
              </h4>
              <form onSubmit={handleNewsletterSubmit} className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={newsletterEmail}
                    onChange={(e) => setNewsletterEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="flex-1 px-3 py-2 bg-[#2D2422] border border-stone-700 rounded-lg text-xs text-white placeholder-stone-500 focus:outline-none focus:border-[#B86544]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                  >
                    Subscribe
                  </button>
                </div>
                {subscribed ? (
                  <p className="text-[11px] text-emerald-400">Thank you for subscribing!</p>
                ) : (
                  <p className="text-[11px] text-stone-500">
                    No spam. Unsubscribe anytime.
                  </p>
                )}
              </form>
            </div>

          </div>

          {/* Bottom Copyright Bar */}
          <div className="mt-14 pt-8 border-t border-stone-800/80 flex flex-col sm:flex-row items-center justify-between text-xs text-stone-500">
            <p>© 2026 Strand &amp; Co., a JACOH Corp company. All rights reserved.</p>
          </div>
        </div>
      </footer>

      {/* ─── Size / Variant Picker Popup ─── */}
      {variantModalProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4"
          onClick={() => setVariantModalProduct(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-stone-200 w-full max-w-sm p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#B86544]">
                  Select Size
                </p>
                <h3 className="text-base font-serif font-bold text-[#1C1917] mt-0.5">
                  {variantModalProduct.name}
                </h3>
              </div>
              <button
                onClick={() => setVariantModalProduct(null)}
                className="text-stone-400 hover:text-stone-600 text-lg leading-none px-1"
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {variantModalProduct.variants.map((variant) => {
                const isSelected = selectedVariant?.id === variant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    disabled={variant.stock <= 0}
                    onClick={() => setSelectedVariant(variant)}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'border-[#B86544] bg-[#FAF2EF] ring-1 ring-[#B86544]'
                        : 'border-stone-200 hover:border-stone-300 bg-white'
                    } ${variant.stock <= 0 ? 'opacity-40 cursor-not-allowed' : ''}`}
                  >
                    <div className="text-sm font-bold text-[#1C1917]">{variant.label}</div>
                    <div className="text-xs font-medium text-[#A25034] mt-0.5">
                      ₱{variant.price.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setVariantModalProduct(null)}
                className="flex-1 py-2.5 px-4 rounded-xl border border-stone-200 text-xs font-semibold text-stone-600 hover:bg-stone-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedVariant || selectedVariant.stock <= 0}
                onClick={handleConfirmVariantAdd}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold transition-colors disabled:opacity-50"
              >
                Add to Cart
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ShopHome;
