"use client";

import { useEffect, useState } from "react";

const backend = process.env.NEXT_PUBLIC_BACKEND_BASE || "http://localhost:8000";

type FBPage = { page_id?: string | null; name: string; ig_user_id?: string | null };
type PagesResp = { data: FBPage[]; connected: boolean };

export default function Pages() {
  const [pages, setPages] = useState<FBPage[]>([]);
  const [connected, setConnected] = useState(false);
  const [pickedIG, setPickedIG] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  async function fetchPages() {
    try {
      setLoading(true);
      setErr(null);
      const r = await fetch(`${backend}/api/ig/pages`);
      if (!r.ok) throw new Error(await r.text());
      const j: PagesResp = await r.json();
      setPages(j.data || []);
      setConnected(Boolean(j.connected));
    } catch (e: any) {
      setErr(e.message || "Sayfalar alınamadı.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchPages(); }, []);

  async function connectFacebook() {
    try {
      setConnecting(true);
      const r = await fetch(`${backend}/api/auth/facebook/login`);
      if (!r.ok) throw new Error(await r.text());
      const j = await r.json();
      if (j.auth_url) window.location.href = j.auth_url;
      else alert("Beklenen yanıt alınamadı (auth_url yok).");
    } catch (e: any) {
      alert("Bağlanırken hata: " + (e?.message || e));
    } finally {
      setConnecting(false);
    }
  }

  async function disconnectFacebook() {
    try {
      setDisconnecting(true);
      const r = await fetch(`${backend}/api/auth/facebook/logout`, { method: "POST" });
      if (!r.ok) throw new Error(await r.text());
      setPickedIG("");
      await fetchPages();
      alert("Bağlantı kesildi.");
    } catch (e: any) {
      alert("Bağlantı kesilirken hata: " + (e?.message || e));
    } finally {
      setDisconnecting(false);
    }
  }

  async function saveDefaultPage() {
    if (!pickedIG) return alert("Bir Instagram sayfası seçin.");
    try {
      setSaving(true);
      const payload = {
        feed_url: "",
        ig_page_id: pickedIG,
        template: {
          text: "Son dakika başlık",
          fontSize: 48,
          lineHeight: 1.1,
          color: "#ffffff",
          align: "center",
          box: { x: 40, y: 40, w: 600, h: 200 },
          background_url: "",
          overlay_url: "",
          format: "square",
          overlay_box: { x: 0, y: 0, w: 1080, h: 1080 },
          overlay_opacity: 1,
          overlay_keep_ratio: true
        }
      };
      const r = await fetch(`${backend}/api/job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!r.ok) throw new Error(await r.text());
      alert("Seçtiğin Instagram sayfası kaydedildi.");
    } catch (e: any) {
      alert("Kaydederken hata: " + (e?.message || e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main style={{ padding: 24, fontFamily: "Inter, system-ui, sans-serif", maxWidth: 920, margin: "0 auto" }}>
      <h1 style={{ fontSize: 24, marginBottom: 12 }}>Sayfalar (Facebook & Instagram)</h1>

      {/* Bağlan/Kopar kartı */}
      <div
        style={{
          padding: 16,
          border: "1px solid #ddd",
          borderRadius: 12,
          background: "#fff",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 16
        }}
      >
        <div>
          <div style={{ fontWeight: 700 }}>
            {connected ? "Facebook bağlı" : "Facebook hesabını bağla"}
          </div>
          <div style={{ fontSize: 13, color: "#555" }}>
            Instagram Business/Creator sayfalarını otomatik çekmek için Facebook ile bağlan.
          </div>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          {connected && (
            <button
              onClick={disconnectFacebook}
              disabled={disconnecting}
              style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10, background: "#fff" }}
            >
              {disconnecting ? "Kesiliyor…" : "Bağlantıyı Kes"}
            </button>
          )}
          <button
            onClick={connectFacebook}
            disabled={connecting}
            style={{ padding: "10px 12px", border: 0, borderRadius: 10, background: "#1877f2", color: "#fff", cursor: "pointer" }}
          >
            {connecting ? "Yönlendiriliyor…" : connected ? "Tekrar Bağlan" : "Facebook ile Bağlan"}
          </button>
        </div>
      </div>

      {err && <div style={{ marginBottom: 12, color: "#b91c1c" }}>Hata: {err}</div>}
      {loading && <div style={{ marginBottom: 12 }}>Yükleniyor…</div>}

      {/* Liste */}
      <div style={{ padding: 16, border: "1px solid #ddd", borderRadius: 12, background: "#fff" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <strong>Instagram sayfaları</strong>
          <button onClick={fetchPages} style={{ padding: "8px 10px", border: "1px solid #ddd", borderRadius: 10, background: "#fff" }}>
            Yenile
          </button>
        </div>

        {pages.length === 0 ? (
          <div style={{ color: "#555" }}>
            Sayfa bulunamadı. Bağlantıyı tamamlayın ya da `.env` içindeki <code>IG_PAGES</code> değişkenini doldurun.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th style={{ padding: "8px 0", borderBottom: "1px solid #eee" }}>Ad</th>
                <th style={{ padding: "8px 0", borderBottom: "1px solid #eee" }}>IG User ID</th>
                <th style={{ padding: "8px 0", borderBottom: "1px solid #eee" }}>Seç</th>
              </tr>
            </thead>
            <tbody>
              {pages.map((p, i) => (
                <tr key={i}>
                  <td style={{ padding: "10px 0", borderBottom: "1px solid #f2f2f2" }}>{p.name}</td>
                  <td style={{ padding: "10px 0", borderBottom: "1px solid #f2f2f2" }}>{p.ig_user_id || "-"}</td>
                  <td style={{ padding: "10px 0", borderBottom: "1px solid " + (pickedIG === (p.ig_user_id || "") ? "#16a34a" : "#f2f2f2") }}>
                    <input
                      type="radio"
                      name="pick"
                      disabled={!p.ig_user_id}
                      value={p.ig_user_id || ""}
                      onChange={(e) => setPickedIG(e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div style={{ marginTop: 12 }}>
          <button
            onClick={saveDefaultPage}
            disabled={!pickedIG || saving}
            style={{ padding: "10px 12px", border: 0, borderRadius: 10, background: pickedIG ? "#10b981" : "#9ca3af", color: "#fff", cursor: pickedIG ? "pointer" : "not-allowed" }}
          >
            {saving ? "Kaydediliyor…" : "Seç ve Kaydet"}
          </button>
          <a href="/" style={{ marginLeft: 10, fontSize: 13 }}>Dashboard’a dön</a>
        </div>
      </div>
    </main>
  );
}
