import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { apiRequest } from "@/lib/api/http";

/** One-time page a new staff member opens from the activation link to choose their PIN/password. */
export default function StaffActivatePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [secret, setSecret] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async () => {
    if (secret !== again) return setMsg({ ok: false, text: "The two entries do not match." });
    setBusy(true);
    const res = await apiRequest("POST", "/staff/activate", { token, newSecret: secret });
    setBusy(false);
    setMsg(
      res.ok
        ? { ok: true, text: "Done. Now sign in with your employee ID; you will set up Google Authenticator next." }
        : { ok: false, text: res.error.message || "This link is invalid or expired. Ask your admin for a new one." }
    );
  };

  return (
    <main className="mx-auto max-w-sm space-y-4 p-6">
      <h1 className="text-xl font-bold">Activate your HyperMart staff account</h1>
      {!token ? (
        <p className="text-sm text-red-700">This link is incomplete. Ask your admin for a new one.</p>
      ) : (
        <>
          <p className="text-sm text-stone-600">
            Choose your PIN (6 digits) or password (12 or more characters). You can use this link once.
          </p>
          <input aria-label="New PIN or password" type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} className="w-full rounded-xl border p-3" />
          <input aria-label="Repeat" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className="w-full rounded-xl border p-3" />
          <button type="button" disabled={busy || !secret} onClick={() => void submit()} className="w-full rounded-xl bg-[#07563B] p-3 font-bold text-white disabled:opacity-50">
            {busy ? "Saving…" : "Activate account"}
          </button>
        </>
      )}
      {msg && <p className={msg.ok ? "text-sm text-emerald-700" : "text-sm text-red-700"}>{msg.text}</p>}
      <Link to="/login" className="text-sm underline">Go to sign in</Link>
    </main>
  );
}
