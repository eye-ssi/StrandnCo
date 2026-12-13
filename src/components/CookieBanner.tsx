import { useEffect, useState } from 'react';
import { Cookie } from 'lucide-react';

const COOKIE_CONSENT_KEY = 'strand_cookie_consent';

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(COOKIE_CONSENT_KEY);
      if (!saved) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  const handleChoice = (choice: 'all' | 'essential') => {
    try {
      localStorage.setItem(
        COOKIE_CONSENT_KEY,
        JSON.stringify({ choice, savedAt: new Date().toISOString() })
      );
    } catch {
      // Ignore storage errors
    }
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <aside
      role="region"
      aria-label="Cookie Policy"
      className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-white rounded-2xl border border-[#EBE5DF] shadow-xl p-5 space-y-3"
    >
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-xl bg-[#FAF7F2] border border-[#EBE5DF] flex items-center justify-center flex-shrink-0">
          <Cookie className="w-4 h-4 text-[#B86544]" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h3 className="text-xs font-bold text-[#221C1A]">Cookie Policy</h3>
          <p className="text-[11px] text-[#6B5D54] leading-relaxed">
            Strand &amp; Co. uses essential cookies and local storage to keep your shopping bag,
            sign-in session, and security preferences working properly.
          </p>
        </div>
      </div>

      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <button
          type="button"
          onClick={() => handleChoice('essential')}
          className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A] transition-colors"
        >
          Essential Only
        </button>
        <button
          type="button"
          onClick={() => handleChoice('all')}
          className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold transition-colors"
        >
          Accept All
        </button>
      </div>
    </aside>
  );
}

export default CookieBanner;
