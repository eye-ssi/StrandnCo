import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import { useCustomerAuth } from "@/context/CustomerAuthContext";
import { useAuth } from "@/context/AuthContext";
import { JacohLogo } from "@/components/JacohLogo";
import {
  checkServerLoginLock,
  recordServerLoginFailure,
  resetServerLoginAttempts,
  verifyPasswordOverride,
} from "@/lib/authSecurityService";

function formatRemaining(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export default function UserLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);

  const {
    login: customerLogin,
    loginFromRemoteProfile,
    logout: customerLogout,
  } = useCustomerAuth();
  const { login: adminLogin, logout: adminLogout } = useAuth();
  const navigate = useNavigate();

  // Close modal with Esc key
  useEffect(() => {
    if (!showForgotModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowForgotModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showForgotModal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();

      // 1. Check server-side 5-minute temporary block first
      const lockStatus = await checkServerLoginLock(normalizedEmail);
      if (lockStatus.is_locked) {
        setError(
          `Too many failed attempts. Sign-in is temporarily blocked for 5 minutes (try again in ${formatRemaining(
            lockStatus.remaining_seconds
          )}).`
        );
        setShowForgotModal(true);
        return;
      }

      // 2. Check if this email has a server-side hashed password override from a password reset
      const overrideCheck = await verifyPasswordOverride(normalizedEmail, password);

      let isPortalUser = false;
      let isCustomer = false;

      if (overrideCheck.hasOverride) {
        if (overrideCheck.valid) {
          isPortalUser = adminLogin(normalizedEmail, password, true);
          if (!isPortalUser) {
            isCustomer = customerLogin(normalizedEmail, password, true);
            if (!isCustomer) {
              // Customer exists on server (e.g. different device/browser) — hydrate local session
              let remoteProfile: { id?: string; name?: string; email: string; phone?: string } = {
                email: normalizedEmail,
              };
              try {
                const syncRes = await fetch('/api/customer-sync');
                if (syncRes.ok) {
                  const syncJson = await syncRes.json();
                  const found = Array.isArray(syncJson?.customers)
                    ? syncJson.customers.find(
                        (c: any) => String(c?.email || '').trim().toLowerCase() === normalizedEmail
                      )
                    : null;
                  if (found) {
                    remoteProfile = {
                      id: found.id,
                      name: found.name,
                      email: normalizedEmail,
                      phone: found.phone,
                    };
                  }
                }
              } catch {
                // Fall back to minimal email profile
              }
              loginFromRemoteProfile(remoteProfile, password);
              isCustomer = true;
            }
          }
        }
      } else {
        isPortalUser = adminLogin(normalizedEmail, password);
        if (!isPortalUser) {
          isCustomer = customerLogin(normalizedEmail, password);
        }
      }

      if (isPortalUser) {
        await resetServerLoginAttempts(normalizedEmail);
        customerLogout();
        navigate("/admin/dashboard", { replace: true });
        return;
      }

      if (isCustomer) {
        await resetServerLoginAttempts(normalizedEmail);
        adminLogout();
        navigate("/shop", { replace: true });
        return;
      }

      // 3. Record failed attempt on the server
      const failStatus = await recordServerLoginFailure(normalizedEmail);
      if (failStatus.show_forgot_modal || failStatus.failed_count >= 5) {
        setShowForgotModal(true);
      }

      throw new Error("Invalid email or password. Please try again.");
    } catch (err: any) {
      setError(err?.message || "Invalid email or password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoToReset = () => {
    setShowForgotModal(false);
    const trimmed = email.trim();
    navigate(
      trimmed ? `/reset-password?email=${encodeURIComponent(trimmed)}` : "/reset-password"
    );
  };

  return (
    <div className="min-h-screen bg-[#FAF7F2] flex flex-col font-sans">
      <Navbar />

      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="bg-white rounded-2xl border border-[#EBE5DF] shadow-sm p-8 w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-8">
            <JacohLogo size={36} className="justify-center mb-3" />
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">
              Welcome Back
            </h1>
            <p className="text-stone-500 text-xs mt-1">
              Sign in to your Strand &amp; Co. account
            </p>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3 mb-6">
              {error}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-xs text-stone-400 hover:text-stone-600"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold rounded-xl shadow-sm transition-all disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {loading ? "Signing in..." : "Sign In"}
            </button>
          </form>

          {/* Footer Link */}
          <p className="text-center text-xs text-stone-500 mt-6">
            New customer?{" "}
            <Link to="/register" className="text-[#B86544] font-semibold hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-password-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={() => setShowForgotModal(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-[#EBE5DF] shadow-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h2
                id="forgot-password-title"
                className="text-lg font-serif font-bold text-[#221C1A]"
              >
                Forgot your password?
              </h2>
              <p className="text-xs text-[#6B5D54] leading-relaxed">
                You&apos;ve entered the wrong password 5 times. Would you like to reset it?
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForgotModal(false)}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGoToReset}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold shadow-sm transition-colors"
              >
                Reset Password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export { UserLogin };
