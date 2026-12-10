import { useState } from "react";
import type { FormEvent } from "react";
import { BriefcaseBusiness, LockKeyhole, Mail, Sparkles } from "lucide-react";
import { api } from "./api";
import type { AuthResult } from "./types";

type Props = { onAuthenticated: (result: AuthResult) => void };

export default function AuthScreen({ onAuthenticated }: Props) {
  const [registering, setRegistering] = useState(false);
  const [businessName, setBusinessName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<AuthResult>(
        registering ? "/auth/register" : "/auth/login",
        {
          method: "POST",
          body: JSON.stringify(
            registering
              ? { business_name: businessName, currency, email, password }
              : { email, password },
          ),
        },
      );
      onAuthenticated(result);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="auth-brand">
          <div className="brand-symbol">A</div>
          <div>
            <strong>AMEERA</strong>
            <span>BUSINESS INTELLIGENCE</span>
          </div>
        </div>
        <div className="auth-intro">
          <div className="auth-icon"><Sparkles size={18} /></div>
          <p className="eyebrow">{registering ? "CREATE A SECURE WORKSPACE" : "BUSINESS WORKSPACE"}</p>
          <h1>{registering ? "Start managing your business" : "Welcome back"}</h1>
          <p>
            {registering
              ? "Your records are private to your business and start empty."
              : "Sign in to access your business records and reports."}
          </p>
        </div>
        <form className="auth-form" onSubmit={submit}>
          {registering && (
            <>
              <label className="form-field">
                <span>Business name</span>
                <div className="input-with-icon">
                  <BriefcaseBusiness size={15} />
                  <input value={businessName} onChange={(event) => setBusinessName(event.target.value)} minLength={2} maxLength={120} required />
                </div>
              </label>
              <label className="form-field">
                <span>Business currency</span>
                <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
                  <option value="USD">USD — US Dollar</option>
                  <option value="INR">INR — Indian Rupee</option>
                  <option value="EUR">EUR — Euro</option>
                  <option value="GBP">GBP — Pound Sterling</option>
                  <option value="CAD">CAD — Canadian Dollar</option>
                  <option value="AUD">AUD — Australian Dollar</option>
                </select>
              </label>
            </>
          )}
          <label className="form-field">
            <span>Email address</span>
            <div className="input-with-icon">
              <Mail size={15} />
              <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
          </label>
          <label className="form-field">
            <span>Password</span>
            <div className="input-with-icon">
              <LockKeyhole size={15} />
              <input
                type="password"
                autoComplete={registering ? "new-password" : "current-password"}
                minLength={registering ? 12 : 1}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            {registering && <small>Use at least 12 characters.</small>}
          </label>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <button type="submit" className="button button-primary auth-submit" disabled={busy}>
            {busy ? "Please wait…" : registering ? "Create business account" : "Sign in"}
          </button>
        </form>
        <p className="auth-switch">
          {registering ? "Already have an account?" : "New to AMEERA?"}{" "}
          <button type="button" onClick={() => { setRegistering(!registering); setError(""); }}>
            {registering ? "Sign in" : "Create account"}
          </button>
        </p>
        <p className="auth-security">Secure, tenant-isolated business data</p>
      </section>
    </main>
  );
}
