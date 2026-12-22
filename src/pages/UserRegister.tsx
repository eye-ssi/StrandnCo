import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import { useCustomerAuth } from "@/context/CustomerAuthContext";
import { JacohLogo } from "@/components/JacohLogo";
import {
  SECURITY_QUESTIONS,
  saveSecurityQuestions,
} from "@/lib/authSecurityService";

interface FormData {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

interface FormErrors {
  fullName?: string;
  email?: string;
  phone?: string;
  password?: string;
  confirmPassword?: string;
}

export default function UserRegister() {
  const [step, setStep] = useState<1 | 2>(1);
  const [form, setForm] = useState<FormData>({
    fullName: "",
    email: "",
    phone: "",
    password: "",
    confirmPassword: "",
  });

  const [answers, setAnswers] = useState<Record<number, string>>({
    1: "",
    2: "",
    3: "",
    4: "",
    5: "",
  });
  const [answerErrors, setAnswerErrors] = useState<Record<number, string>>({});

  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState("");
  const [loading, setLoading] = useState(false);

  const { register } = useCustomerAuth();
  const navigate = useNavigate();

  const validateStep1 = (): boolean => {
    const errs: FormErrors = {};
    if (!form.fullName.trim()) errs.fullName = "Full name is required";
    if (!form.email.trim()) {
      errs.email = "Email is required";
    } else if (!/\S+@\S+\.\S+/.test(form.email)) {
      errs.email = "Invalid email address";
    }
    if (!form.phone.trim()) {
      errs.phone = "Phone number is required";
    } else if (!/^09\d{9}$/.test(form.phone.replace(/[-\s]/g, ""))) {
      errs.phone = "Enter a valid 11-digit PH mobile (e.g. 09171234567)";
    }
    if (!form.password) {
      errs.password = "Password is required";
    } else if (form.password.length < 8) {
      errs.password = "Password must be at least 8 characters";
    }
    if (form.password !== form.confirmPassword) {
      errs.confirmPassword = "Passwords do not match";
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const validateStep2 = (): boolean => {
    const errs: Record<number, string> = {};
    for (const q of SECURITY_QUESTIONS) {
      if (!(answers[q.id] || "").trim()) {
        errs[q.id] = "This answer cannot be blank";
      }
    }
    setAnswerErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setServerError("");
    if (!validateStep1()) return;
    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError("");
    if (!validateStep2()) return;

    setLoading(true);
    try {
      const saved = await saveSecurityQuestions(form.email, answers);
      if (!saved.ok) {
        throw new Error(saved.error || "Unable to save security questions.");
      }

      const success = register(
        form.fullName,
        form.email,
        form.password,
        form.phone
      );
      if (!success) {
        throw new Error("This email is already registered. Please sign in.");
      }

      // Ensure the customer row is pushed to Supabase before navigating away
      try {
        await fetch("/api/customer-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.fullName.trim(),
            email: form.email.trim().toLowerCase(),
            phone: form.phone.trim(),
          }),
        });
      } catch {
        // Non-blocking fallback
      }

      navigate("/");
    } catch (err: any) {
      setServerError(err?.message || "Registration failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF7F2] flex flex-col font-sans">
      <Navbar />

      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="bg-white rounded-2xl border border-[#EBE5DF] shadow-sm p-8 w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-6">
            <JacohLogo size={36} className="justify-center mb-3" />
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">
              {step === 1 ? "Create Account" : "Security Questions"}
            </h1>
            <p className="text-stone-500 text-xs mt-1">
              {step === 1
                ? "Join Strand & Co. for custom hair care recommendations"
                : "Step 2 of 2: Answer all 5 questions to protect your account"}
            </p>
          </div>

          {serverError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3 mb-6">
              {serverError}
            </div>
          )}

          {step === 1 ? (
            <form onSubmit={handleNextStep} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  placeholder="Maria Santos"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                    errors.fullName ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                  }`}
                />
                {errors.fullName && <p className="text-red-500 text-[10px] mt-1">{errors.fullName}</p>}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="maria@example.com"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                    errors.email ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                  }`}
                />
                {errors.email && <p className="text-red-500 text-[10px] mt-1">{errors.email}</p>}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Mobile Number
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  value={form.phone}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 11);
                    setForm({ ...form, phone: digits });
                    if (digits.length >= 2 && !digits.startsWith("09")) {
                      setErrors((prev) => ({ ...prev, phone: "Phone number must start with 09" }));
                    } else if (errors.phone) {
                      setErrors((prev) => ({ ...prev, phone: undefined }));
                    }
                  }}
                  placeholder="09123456789"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                    errors.phone ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                  }`}
                />
                {errors.phone && <p className="text-red-500 text-[10px] mt-1">{errors.phone}</p>}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="Min. 8 characters"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                    errors.password ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                  }`}
                />
                {errors.password && <p className="text-red-500 text-[10px] mt-1">{errors.password}</p>}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Confirm Password
                </label>
                <input
                  type="password"
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                  placeholder="Repeat password"
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                    errors.confirmPassword ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                  }`}
                />
                {errors.confirmPassword && (
                  <p className="text-red-500 text-[10px] mt-1">{errors.confirmPassword}</p>
                )}
              </div>

              <button
                type="submit"
                className="w-full py-3 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold rounded-xl shadow-sm transition-all mt-2"
              >
                Continue to Security Questions
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {SECURITY_QUESTIONS.map((q) => (
                <div key={q.id}>
                  <label className="block text-[11px] font-semibold text-[#221C1A] mb-1">
                    {q.id}. {q.prompt}
                  </label>
                  <input
                    type="text"
                    required
                    value={answers[q.id] || ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAnswers((prev) => ({ ...prev, [q.id]: val }));
                      if (answerErrors[q.id]) {
                        setAnswerErrors((prev) => {
                          const next = { ...prev };
                          delete next[q.id];
                          return next;
                        });
                      }
                    }}
                    placeholder="Your answer"
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      answerErrors[q.id] ? "border-red-500 bg-red-50" : "border-[#EBE5DF]"
                    }`}
                  />
                  {answerErrors[q.id] && (
                    <p className="text-red-500 text-[10px] mt-1">{answerErrors[q.id]}</p>
                  )}
                </div>
              ))}

              <div className="flex flex-col-reverse sm:flex-row gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="w-full sm:w-1/3 py-3 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full sm:w-2/3 py-3 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold rounded-xl shadow-sm transition-all disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {loading ? "Creating Account..." : "Create Account"}
                </button>
              </div>
            </form>
          )}

          <p className="text-center text-xs text-stone-500 mt-6">
            Already have an account?{" "}
            <Link to="/login" className="text-[#B86544] font-semibold hover:underline">
              Sign In
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export { UserRegister };
