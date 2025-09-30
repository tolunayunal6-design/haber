"use client";

import { useEffect, useState } from "react";
import { Rnd } from "react-rnd";

type Box = { x: number; y: number; w: number; h: number };
type TemplateConfig = {
  text: string;
  fontSize: number;
  lineHeight: number;
  color: string;
  align: "left" | "center" | "right";
  box: Box;
  background_url?: string;
  format?: "square" | "portrait" | "landscape";

  // Overlay
  overlay_url?: string;
  overlay_box?: Box;
  overlay_opacity?: number;
  overlay_keep_ratio?: boolean;

  // Logo
  logo_url?: string;
  logo_box?: Box;
  logo_opacity?: number;
  logo_keep_ratio?: boolean;
};

type JobData = {
  active: boolean;
  feed_url: string;
  ig_page_id: string;
  template: TemplateConfig;
};

const backend = process.env.NEXT_PUBLIC_BACKEND_BASE || "http://localhost:8000";

async function api<T>(path: string, opts?: RequestInit): Promise<T> {
  const r = await fetch(`${backend}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts?.headers || {}) },
  });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export default function Dashboard() {
  const [job, setJob] = useState<JobData | null>(null);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [uploadingOverlay, setUploadingOverlay] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => {
    (async () => {
      const jobRes = await api<{ data: JobData }>("/api/job");
      // overlay/logo varsayılanlarını doldur
      const t = jobRes.data.template || ({} as TemplateConfig);
      jobRes.data.template = {
        text: t.text ?? "Son dakika başlık",
        fontSize: t.fontSize ?? 48,
        lineHeight: t.lineHeight ?? 1.1,
        color: t.color ?? "#ffffff",
        align: (t.align as any) ?? "left", // <<< SOL varsayılan
        box: t.box ?? { x: 40, y: 40, w: 600, h: 200 },
        background_url: t.background_url ?? "",
        format: (t.format as any) ?? "square",
        overlay_url: t.overlay_url ?? "",
        overlay_box: t.overlay_box ?? undefined,
        overlay_opacity: t.overlay_opacity ?? 1.0,
        overlay_keep_ratio: t.overlay_keep_ratio ?? true,
        logo_url: t.logo_url ?? "",
        logo_box: t.logo_box ?? undefined,
        logo_opacity: t.logo_opacity ?? 1.0,
        logo_keep_ratio: t.logo_keep_ratio ?? true,
      };
      setJob(jobRes.data);
    })();
  }, []);

  const updateJob = (patch: Partial<JobData>) =>
    setJob((prev) => (prev ? { ...prev, ...patch } : prev));

  const updateTemplate = (patch: Partial<TemplateConfig>) =>
    setJob((prev) =>
      prev ? { ...prev, template: { ...(prev.template || ({} as any)), ...patch } } : prev
    );

  const onSave = async () => {
    if (!job) return;
    setSaving(true);
    try {
      await api("/api/job", {
        method: "POST",
        body: JSON.stringify({
          feed_url: job.feed_url,
          ig_page_id: job.ig_page_id,
          template: job.template,
        }),
      });
    } finally {
      setSaving(false);
    }
  };

  const onStart = async () => {
    setStarting(true);
    try {
      await onSave();
      await api("/api/job/start", { method: "POST" });
      setJob((j) => (j ? { ...j, active: true } : j));
    } catch (e: any) {
      alert("Başlatılamadı: " + e.message);
    } finally {
      setStarting(false);
    }
  };

  const onStop = async () => {
    setStopping(true);
    try {
      await api("/api/job/stop", { method: "POST" });
      setJob((j) => (j ? { ...j, active: false } : j));
    } finally {
      setStopping(false);
    }
  };

  function sizeFor(format?: string) {
    switch (format) {
      case "portrait":
        return { w: 1080, h: 1350 }; // 4:5
      case "landscape":
        return { w: 1350, h: 1080 }; // 5:4
      default:
        return { w: 1080, h: 1080 }; // square
    }
  }

  const upload = async (kind: "overlay" | "logo", file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`${backend}/api/upload?kind=${kind}`, {
      method: "POST",
      body: fd, // Content-Type'i fetch belirler (multipart/form-data)
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || "Yükleme başarısız");
    }
    return (await res.json()) as { status: string; url: string };
  };

  // ===== File input handler'ları (NULL hatası fix) =====
  const handleOverlayUpload: React.ChangeEventHandler<HTMLInputElement> = async (e) => {
    const inputEl = e.currentTarget; // referansı başta al
    const file = inputEl.files?.[0];
    if (!file || !job) return;

    try {
      setUploadingOverlay(true);
      const out = await upload("overlay", file);
      const dimNow = sizeFor(job.template?.format);
      updateTemplate({
        overlay_url: out.url,
        overlay_box: { x: 0, y: 0, w: dimNow.w, h: dimNow.h },
      });
    } catch (err: any) {
      alert("Overlay yükleme hatası: " + (err?.message || err));
    } finally {
      setUploadingOverlay(false);
      if (inputEl) inputEl.value = ""; // güvenli temizlik
    }
  };

  const handleLogoUpload: React.ChangeEventHandler<HTMLInputElement> = async (e) => {
    const inputEl = e.currentTarget; // referansı başta al
    const file = inputEl.files?.[0];
    if (!file || !job) return;

    try {
      setUploadingLogo(true);
      const out = await upload("logo", file);
      const dimNow = sizeFor(job.template?.format);
      updateTemplate({
        logo_url: out.url,
        logo_box: { x: dimNow.w - 240, y: dimNow.h - 240, w: 200, h: 200 },
      });
    } catch (err: any) {
      alert("Logo yükleme hatası: " + (err?.message || err));
    } finally {
      setUploadingLogo(false);
      if (inputEl) inputEl.value = ""; // güvenli temizlik
    }
  };

  if (!job) {
    return (
      <main style={{ padding: 24 }}>
        <h1>Autoposter – Dashboard</h1>
        <p>Yükleniyor…</p>
      </main>
    );
  }

  const dim = sizeFor(job.template?.format);
  const textBox = job.template?.box || { x: 40, y: 40, w: Math.round(dim.w * 0.6), h: 200 };

  const overlayBox: Box =
    job.template.overlay_box || ({ x: 0, y: 0, w: dim.w, h: dim.h } as Box);

  const logoBox: Box =
    job.template.logo_box || ({ x: dim.w - 240, y: dim.h - 240, w: 200, h: 200 } as Box);

  // alignToCss artık yalnızca textAlign'ı etkilesin; konumlandırma hep SOL-ÜST
  const alignToCss = job.template.align ?? "left";

  return (
    <main
      style={{
        padding: 24,
        fontFamily: "Inter, system-ui, sans-serif",
        display: "grid",
        gap: 24,
        gridTemplateColumns: "1fr 420px",
      }}
    >
      {/* Editor */}
      <section>
        <h2 style={{ fontSize: 18, marginBottom: 12 }}>Şablon Düzenleyici</h2>

        <div
          style={{
            width: dim.w,
            height: dim.h,
            position: "relative",
            borderRadius: 16,
            overflow: "hidden",
            boxShadow: "0 10px 30px rgba(0,0,0,0.15)",
            background: "#111",
            userSelect: "none",
          }}
        >
          {/* Background */}
          {job.template.background_url ? (
            <img
              src={job.template.background_url}
              alt="bg"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
          ) : null}

          {/* Overlay (drag/resize) */}
          {job.template.overlay_url ? (
            <Rnd
              bounds="parent"
              lockAspectRatio={!!job.template.overlay_keep_ratio}
              size={{ width: overlayBox.w, height: overlayBox.h }}
              position={{ x: overlayBox.x, y: overlayBox.y }}
              onDragStop={(_, data) =>
                updateTemplate({
                  overlay_box: {
                    ...overlayBox,
                    x: data.x,
                    y: data.y,
                  },
                })
              }
              onResizeStop={(_, __, ref, ___, pos) =>
                updateTemplate({
                  overlay_box: {
                    x: pos.x,
                    y: pos.y,
                    w: Math.round(ref.offsetWidth),
                    h: Math.round(ref.offsetHeight),
                  },
                })
              }
              // <<< Tüm kenarlardan boyutlandırma açık
              enableResizing={{
                top: true,
                right: true,
                bottom: true,
                left: true,
                topRight: true,
                bottomRight: true,
                bottomLeft: true,
                topLeft: true,
              }}
            >
              <img
                src={job.template.overlay_url}
                alt="overlay"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: job.template.overlay_keep_ratio ? "contain" : "fill",
                  opacity: job.template.overlay_opacity ?? 1,
                  pointerEvents: "none",
                }}
              />
            </Rnd>
          ) : null}

          {/* Text box (drag/resize) */}
          <Rnd
            bounds="parent"
            size={{ width: textBox.w, height: textBox.h }}
            position={{ x: textBox.x, y: textBox.y }}
            onDragStop={(_, data) =>
              updateTemplate({ box: { ...textBox, x: data.x, y: data.y } })
            }
            onResizeStop={(_, __, ref, ___, pos) =>
              updateTemplate({
                box: {
                  x: pos.x,
                  y: pos.y,
                  w: Math.round(ref.offsetWidth),
                  h: Math.round(ref.offsetHeight),
                },
              })
            }
            // <<< Tüm kenarlardan boyutlandırma açık
            enableResizing={{
              top: true,
              right: true,
              bottom: true,
              left: true,
              topRight: true,
              bottomRight: true,
              bottomLeft: true,
              topLeft: true,
            }}
          >
            <div
              style={{
                width: "100%",
                height: "100%",
                padding: 12,
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",   // <<< Üstte hizala
                justifyContent: "flex-start", // <<< Soldan ve üstten başla
                textAlign: "left",            // <<< Hep soldan
                color: job.template.color || "#fff",
                fontWeight: 800,
                fontSize: job.template.fontSize || 48,
                lineHeight: job.template.lineHeight || 1.1,
                background: "rgba(0,0,0,0.15)",
                border: "1px dashed rgba(255,255,255,0.5)",
                borderRadius: 12,
                overflow: "auto",            // taşma olursa kaydır
              }}
            >
              <span style={{ wordBreak: "break-word", width: "100%" }}>
                {job.template.text}
              </span>
            </div>
          </Rnd>

          {/* Logo (drag/resize) */}
          {job.template.logo_url ? (
            <Rnd
              bounds="parent"
              lockAspectRatio={!!job.template.logo_keep_ratio}
              size={{ width: logoBox.w, height: logoBox.h }}
              position={{ x: logoBox.x, y: logoBox.y }}
              onDragStop={(_, data) =>
                updateTemplate({
                  logo_box: {
                    ...logoBox,
                    x: data.x,
                    y: data.y,
                  },
                })
              }
              onResizeStop={(_, __, ref, ___, pos) =>
                updateTemplate({
                  logo_box: {
                    x: pos.x,
                    y: pos.y,
                    w: Math.round(ref.offsetWidth),
                    h: Math.round(ref.offsetHeight),
                  },
                })
              }
              // <<< Tüm kenarlardan boyutlandırma açık
              enableResizing={{
                top: true,
                right: true,
                bottom: true,
                left: true,
                topRight: true,
                bottomRight: true,
                bottomLeft: true,
                topLeft: true,
              }}
            >
              <img
                src={job.template.logo_url}
                alt="logo"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: job.template.logo_keep_ratio ? "contain" : "fill",
                  opacity: job.template.logo_opacity ?? 1,
                  pointerEvents: "none",
                }}
              />
            </Rnd>
          ) : null}
        </div>
      </section>

      {/* Sağ panel */}
      <aside>
        <h2 style={{ fontSize: 18, marginBottom: 12 }}>Ayarlar</h2>
        <div style={{ display: "grid", gap: 12 }}>
          <label style={{ display: "grid", gap: 6 }}>
            <span>RSS Adresi</span>
            <input
              value={job.feed_url}
              onChange={(e) => updateJob({ feed_url: e.target.value })}
              placeholder="https://site.com/rss"
              style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label style={{ display: "grid", gap: 6 }}>
              <span>Format</span>
              <select
                value={job.template.format || "square"}
                onChange={(e) => updateTemplate({ format: e.target.value as any })}
                style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
              >
                <option value="square">Kare (1:1)</option>
                <option value="portrait">Dikey (4:5)</option>
                <option value="landscape">Yatay (5:4)</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 6 }}>
              <span>Hizalama (yalnızca metin içi)</span>
              <select
                value={job.template.align}
                onChange={(e) => updateTemplate({ align: e.target.value as any })}
                style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
              >
                <option value="left">Sol</option>
                <option value="center">Orta</option>
                <option value="right">Sağ</option>
              </select>
            </label>
          </div>

          {/* Background URL (sabit referans için) */}
          <label style={{ display: "grid", gap: 6 }}>
            <span>Arka Plan (opsiyonel, URL)</span>
            <input
              value={job.template.background_url || ""}
              onChange={(e) => updateTemplate({ background_url: e.target.value })}
              placeholder="https://.../bg.jpg"
              style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
            />
          </label>

          {/* OVERLAY: Dosyadan yükle + ayarlar */}
          <div
            style={{
              border: "1px solid #eee",
              borderRadius: 12,
              padding: 12,
              display: "grid",
              gap: 8,
              background: "#fafafa",
            }}
          >
            <strong>Overlay (şeffaf PNG)</strong>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="file"
                accept="image/png"
                disabled={uploadingOverlay}
                onChange={handleOverlayUpload}
              />
              {job.template.overlay_url ? (
                <button
                  onClick={() =>
                    updateTemplate({ overlay_url: "", overlay_box: undefined })
                  }
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid #ddd",
                    background: "#fff",
                  }}
                >
                  Kaldır
                </button>
              ) : null}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label style={{ display: "grid", gap: 6 }}>
                <span>Opaklık</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={job.template.overlay_opacity ?? 1}
                  onChange={(e) =>
                    updateTemplate({ overlay_opacity: parseFloat(e.target.value) })
                  }
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={!!job.template.overlay_keep_ratio}
                  onChange={(e) =>
                    updateTemplate({ overlay_keep_ratio: e.target.checked })
                  }
                />
                Oranı koru
              </label>
            </div>
          </div>

          {/* LOGO: Dosyadan yükle + ayarlar */}
          <div
            style={{
              border: "1px solid #eee",
              borderRadius: 12,
              padding: 12,
              display: "grid",
              gap: 8,
              background: "#fafafa",
            }}
          >
            <strong>Logo (PNG/JPG)</strong>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="file"
                accept="image/png,image/jpeg"
                disabled={uploadingLogo}
                onChange={handleLogoUpload}
              />
              {job.template.logo_url ? (
                <button
                  onClick={() => updateTemplate({ logo_url: "", logo_box: undefined })}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid #ddd",
                    background: "#fff",
                  }}
                >
                  Kaldır
                </button>
              ) : null}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label style={{ display: "grid", gap: 6 }}>
                <span>Opaklık</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={job.template.logo_opacity ?? 1}
                  onChange={(e) =>
                    updateTemplate({ logo_opacity: parseFloat(e.target.value) })
                  }
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={!!job.template.logo_keep_ratio}
                  onChange={(e) =>
                    updateTemplate({ logo_keep_ratio: e.target.checked })
                  }
                />
                Oranı koru
              </label>
            </div>
          </div>

          <label style={{ display: "grid", gap: 6 }}>
            <span>Başlık Metni</span>
            <textarea
              value={job.template.text}
              onChange={(e) => updateTemplate({ text: e.target.value })}
              rows={3}
              style={{
                padding: "10px 12px",
                border: "1px solid #ddd",
                borderRadius: 10,
                resize: "vertical",
              }}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label style={{ display: "grid", gap: 6 }}>
              <span>Yazı Boyutu</span>
              <input
                type="number"
                value={job.template.fontSize}
                onChange={(e) =>
                  updateTemplate({ fontSize: parseInt(e.target.value || "0") || 48 })
                }
                style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
              />
            </label>
            <label style={{ display: "grid", gap: 6 }}>
              <span>Satır Aralığı</span>
              <input
                type="number"
                step="0.05"
                value={job.template.lineHeight}
                onChange={(e) =>
                  updateTemplate({
                    lineHeight: parseFloat(e.target.value || "1.1") || 1.1,
                  })
                }
                style={{ padding: "10px 12px", border: "1px solid #ddd", borderRadius: 10 }}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <a
              href="/pages"
              style={{
                padding: "10px 12px",
                border: "1px solid #ddd",
                borderRadius: 10,
                background: "#fff",
              }}
            >
              Sayfalar
            </a>
            <button
              onClick={onSave}
              disabled={saving}
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #ddd",
                background: "#fff",
              }}
            >
              {saving ? "Kaydediliyor…" : "Kaydet"}
            </button>
            {!job.active ? (
              <button
                onClick={onStart}
                disabled={starting}
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: 0,
                  background: "#10b981",
                  color: "#fff",
                }}
              >
                {starting ? "Başlatılıyor…" : "Başlat"}
              </button>
            ) : (
              <button
                onClick={onStop}
                disabled={stopping}
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: 0,
                  background: "#ef4444",
                  color: "#fff",
                }}
              >
                {stopping ? "Durduruluyor…" : "Durdur"}
              </button>
            )}
          </div>

          <div style={{ marginTop: 8, fontSize: 13, color: "#555" }}>
            Durum: {job.active ? "Çalışıyor" : "Beklemede"}
          </div>
        </div>
      </aside>
    </main>
  );
}
