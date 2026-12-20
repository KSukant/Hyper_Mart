import { useEffect, useState } from "react";
import { Plus, Trash2, MapPin, ShieldCheck } from "lucide-react";
import {
  createMakerApi,
  deleteMakerApi,
  listMakersApi,
  updateMakerApi,
  type MakerItem,
} from "@/lib/api/batch4";
import { toast } from "@/components/ui/primitives";

export default function AdminMakersPage() {
  const [makers, setMakers] = useState<MakerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [story, setStory] = useState("");
  const [foundedYear, setFoundedYear] = useState("");
  const [certs, setCerts] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    const res = await listMakersApi(true);
    setLoading(false);
    if (res.ok) setMakers(res.data.items);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim() || !location.trim()) return;
    setSaving(true);
    const res = await createMakerApi({
      code: code.trim(),
      name: name.trim(),
      location: location.trim(),
      story: story.trim(),
      foundedYear: foundedYear ? Number(foundedYear) : null,
      certs: certs
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
    });
    setSaving(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setCode("");
    setName("");
    setLocation("");
    setStory("");
    setFoundedYear("");
    setCerts("");
    toast(`Maker ${res.data.name} created.`);
    await load();
  };

  const toggleActive = async (m: MakerItem) => {
    const res = await updateMakerApi(m.id, { active: !m.active });
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`${m.name} marked ${res.data.active ? "active" : "inactive"}.`);
    await load();
  };

  const handleDelete = async (m: MakerItem) => {
    if (!window.confirm(`Delete maker ${m.name}? Products will unlink safely.`)) return;
    const res = await deleteMakerApi(m.id);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    toast(`${m.name} deleted.`);
    await load();
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-extrabold text-neutral-900">Makers &amp; Artisans</h1>
        <p className="text-sm text-neutral-600">
          Manage local farms, roasteries, and makers shown in &ldquo;Made by&rdquo; cards on product pages.
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="grid gap-3 rounded-2xl border border-neutral-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-3"
      >
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Code (e.g. MK-001)"
          required
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Maker name"
          required
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="Location (e.g. Pollachi, TN)"
          required
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          type="number"
          value={foundedYear}
          onChange={(e) => setFoundedYear(e.target.value)}
          placeholder="Founded year (optional)"
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={certs}
          onChange={(e) => setCerts(e.target.value)}
          placeholder="Certs comma-separated (FSSAI, Organic)"
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm sm:col-span-2"
        />
        <textarea
          value={story}
          onChange={(e) => setStory(e.target.value)}
          placeholder="Short maker story..."
          rows={2}
          className="rounded-xl border border-neutral-300 px-3 py-2 text-sm sm:col-span-2 lg:col-span-3"
        />
        <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> {saving ? "Saving..." : "Add maker"}
          </button>
        </div>
      </form>

      {loading ? (
        <p className="text-sm text-neutral-500">Loading makers...</p>
      ) : makers.length === 0 ? (
        <p className="text-sm text-neutral-500">No makers created yet.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {makers.map((m) => (
            <div
              key={m.id}
              className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-mono text-neutral-500">{m.code}</span>
                  <h2 className="text-base font-bold text-neutral-900">{m.name}</h2>
                  <p className="inline-flex items-center gap-1 text-xs text-neutral-600">
                    <MapPin className="h-3.5 w-3.5" /> {m.location}
                    {m.foundedYear ? ` · Est. ${m.foundedYear}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleActive(m)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      m.active
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-neutral-100 text-neutral-600"
                    }`}
                  >
                    {m.active ? "Active" : "Inactive"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(m)}
                    className="rounded-lg border border-neutral-200 p-1.5 text-rose-700 hover:bg-rose-50"
                    aria-label={`Delete ${m.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {m.story && <p className="text-xs text-neutral-700">{m.story}</p>}
              {m.certs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {m.certs.map((c) => (
                    <span
                      key={c}
                      className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800"
                    >
                      <ShieldCheck className="h-3 w-3" /> {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
