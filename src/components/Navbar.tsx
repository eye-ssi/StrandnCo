import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { JacohLogo } from './JacohLogo';
import { useCart } from '@/context/CartContext';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import { BRANDS } from '@/lib/brands';

export function Navbar({ minimal }: { minimal?: boolean }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileBrandsOpen, setMobileBrandsOpen] = useState(false);
  const [brandsOpen, setBrandsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const { totalItems } = useCart();
  const { isAuthenticated, customer, logout } = useCustomerAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isMinimal =
    minimal ?? ['/login', '/register', '/forgot-password', '/reset-password'].includes(location.pathname);
  const isLanding = location.pathname === '/';

  const brandsContainerRef = useRef<HTMLDivElement>(null);
  const brandsButtonRef = useRef<HTMLButtonElement>(null);
  const closeTimeoutRef = useRef<number | null>(null);

  const half = Math.ceil(BRANDS.length / 2);
  const leftBrands = BRANDS.slice(0, half);
  const rightBrands = BRANDS.slice(half);

  const clearCloseTimer = () => {
    if (closeTimeoutRef.current !== null) {
      window.clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    clearCloseTimer();
    setBrandsOpen(true);
  };

  const handleMouseLeave = () => {
    clearCloseTimer();
    closeTimeoutRef.current = window.setTimeout(() => {
      setBrandsOpen(false);
    }, 150);
  };

  // Close dropdown on route change
  useEffect(() => {
    setBrandsOpen(false);
    setMobileMenuOpen(false);
    setMobileBrandsOpen(false);
  }, [location.pathname, location.search]);

  // Close on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        brandsOpen &&
        brandsContainerRef.current &&
        !brandsContainerRef.current.contains(e.target as Node)
      ) {
        setBrandsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && brandsOpen) {
        setBrandsOpen(false);
        brandsButtonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [brandsOpen]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/shop?q=${encodeURIComponent(searchQuery.trim())}`);
      setSearchOpen(false);
    }
  };

  const isShopActive =
    (location.pathname === '/' || location.pathname === '/shop') &&
    !location.search.includes('brand=');
  const isBrandsActive = location.search.includes('brand=');

  return (
    <header className="sticky top-0 z-50 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#EBE5DF]">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 sm:h-20 gap-2">
          {/* Left: Brand Logo */}
          <Link to="/" className="flex-shrink-0 group min-w-0">
            <JacohLogo size={32} />
          </Link>

          {/* Center: Navigation Links (Shop & Brands only) */}
          {!isMinimal && !isLanding && (
            <nav className="hidden md:flex items-center space-x-8">
              <Link
                to="/shop"
                className={`text-sm font-medium transition-colors ${
                  isShopActive
                    ? 'text-[#B86544] font-semibold'
                    : 'text-[#221C1A]/80 hover:text-[#B86544]'
                }`}
              >
                Shop
              </Link>

              <div
                ref={brandsContainerRef}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
                className="relative"
              >
                <button
                  ref={brandsButtonRef}
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={brandsOpen}
                  aria-controls="brands-mega-menu"
                  onClick={() => setBrandsOpen((prev) => !prev)}
                  className={`text-sm font-medium transition-colors py-2 ${
                    isBrandsActive || brandsOpen
                      ? 'text-[#B86544] font-semibold'
                      : 'text-[#221C1A]/80 hover:text-[#B86544]'
                  }`}
                >
                  Brands
                </button>

                {/* Mega Menu Panel */}
                {brandsOpen && (
                  <div
                    id="brands-mega-menu"
                    className="fixed left-0 right-0 top-20 bg-[#FAF7F2] border-b border-[#EBE5DF] shadow-md z-40 transition-all duration-150 ease-out"
                  >
                    <div className="max-w-4xl mx-auto px-6 py-7 grid grid-cols-2 gap-x-16">
                      <ul className="space-y-1">
                        {leftBrands.map((brand) => (
                          <li key={brand.name}>
                            <Link
                              to={brand.slug ? `/shop?brand=${brand.slug}` : '/shop'}
                              className="flex items-center min-h-[40px] text-sm font-medium tracking-wider text-[#221C1A] hover:text-[#B86544] transition-colors"
                            >
                              {brand.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                      <ul className="space-y-1">
                        {rightBrands.map((brand) => (
                          <li key={brand.name}>
                            <Link
                              to={brand.slug ? `/shop?brand=${brand.slug}` : '/shop'}
                              className="flex items-center min-h-[40px] text-sm font-medium tracking-wider text-[#221C1A] hover:text-[#B86544] transition-colors"
                            >
                              {brand.name}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            </nav>
          )}

          {/* Right: Actions (Search, Cart Bag, Account Profile) */}
          {!isMinimal && (
            <div className="flex items-center space-x-1 sm:space-x-4 flex-shrink-0">
              {!isLanding && (
                <>
                  {/* Search Trigger */}
                  <button
                    onClick={() => setSearchOpen(!searchOpen)}
                    className="p-1.5 sm:p-2 text-[#221C1A]/70 hover:text-[#B86544] transition-colors"
                    title="Search products"
                    aria-label="Search"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </button>

                  {/* Shopping Bag */}
                  <Link
                    to="/cart"
                    className="relative p-1.5 sm:p-2 text-[#221C1A]/70 hover:text-[#B86544] transition-colors"
                    title="Shopping Bag"
                    aria-label="Cart"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                    </svg>
                    {totalItems > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 bg-[#B86544] text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                        {totalItems}
                      </span>
                    )}
                  </Link>
                </>
              )}

              {/* Customer Account */}
              {isAuthenticated && customer ? (
                <div className="hidden sm:flex items-center space-x-3">
                  <Link
                    to="/orders"
                    className="text-xs font-semibold text-[#221C1A] hover:text-[#B86544] transition-colors"
                  >
                    My Orders
                  </Link>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#221C1A]">
                    <svg className="w-4 h-4 text-[#B86544]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    <span>{customer.name.split(' ')[0]}</span>
                  </div>
                  <button
                    onClick={logout}
                    className="text-xs text-stone-500 hover:text-[#B86544] font-medium ml-1"
                    title="Sign out"
                  >
                    Logout
                  </button>
                </div>
              ) : (
                <Link
                  to="/login"
                  className="p-1.5 sm:p-2 text-[#221C1A]/70 hover:text-[#B86544] transition-colors"
                  title="Sign In"
                  aria-label="Account"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                </Link>
              )}

              {/* Mobile Menu Button */}
              {!isLanding && (
                <button
                  onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                  className="md:hidden p-2 text-[#221C1A]"
                  aria-label="Menu"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    {mobileMenuOpen ? (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    ) : (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
                    )}
                  </svg>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Search Bar Dropdown */}
        {!isMinimal && searchOpen && (
          <form onSubmit={handleSearchSubmit} className="py-3 pb-4 border-t border-[#EBE5DF] flex items-center gap-2">
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search shampoo, oils, styling, tools..."
              className="flex-1 px-4 py-2 bg-white border border-[#EBE5DF] rounded-xl text-sm focus:outline-none focus:ring-1 focus:ring-[#B86544]"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-[#B86544] text-white text-sm font-medium rounded-xl hover:bg-[#a05537] transition-colors"
            >
              Search
            </button>
          </form>
        )}

        {/* Mobile Navigation Drawer */}
        {!isMinimal && mobileMenuOpen && (
          <div className="md:hidden py-4 border-t border-[#EBE5DF] space-y-2 max-h-[75vh] overflow-y-auto">
            <Link
              to="/shop"
              onClick={() => setMobileMenuOpen(false)}
              className={`block px-2 py-2.5 text-sm font-medium rounded-lg ${
                isShopActive ? 'text-[#B86544] font-semibold' : 'text-[#221C1A]'
              }`}
            >
              Shop
            </Link>

            <div>
              <button
                type="button"
                aria-expanded={mobileBrandsOpen}
                onClick={() => setMobileBrandsOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-2 py-2.5 text-sm font-medium text-[#221C1A]"
              >
                <span>Brands</span>
                <span className="text-xs text-stone-500">{mobileBrandsOpen ? '−' : '+'}</span>
              </button>

              {mobileBrandsOpen && (
                <div className="pl-4 space-y-1 max-h-72 overflow-y-auto">
                  {BRANDS.map((brand) => (
                    <Link
                      key={brand.name}
                      to={brand.slug ? `/shop?brand=${brand.slug}` : '/shop'}
                      onClick={() => {
                        setMobileBrandsOpen(false);
                        setMobileMenuOpen(false);
                      }}
                      className="flex items-center min-h-[40px] text-sm tracking-wider text-[#221C1A] hover:text-[#B86544]"
                    >
                      {brand.name}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[#EBE5DF] space-y-1">
              {isAuthenticated && customer ? (
                <>
                  <div className="px-2 py-2 text-xs text-stone-500">
                    Signed in as <span className="font-semibold text-[#221C1A]">{customer.name}</span>
                  </div>
                  <Link
                    to="/orders"
                    onClick={() => setMobileMenuOpen(false)}
                    className="block px-2 py-2.5 text-sm font-medium text-[#221C1A] hover:text-[#B86544]"
                  >
                    My Orders
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      logout();
                    }}
                    className="w-full text-left px-2 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg"
                  >
                    Logout
                  </button>
                </>
              ) : (
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="block px-2 py-2.5 text-sm font-medium text-[#221C1A] hover:text-[#B86544]"
                >
                  Sign In / Register
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

export default Navbar;
