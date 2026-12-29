import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PinPad } from "./components/PinPad";
import { faDigits, formatBytes, formatDate, isValidPin } from "./lib/format";
import type { ItemKind, VaultItem } from "./lib/types";
import { MAX_FILE_BYTES, PIN_MAX } from "./lib/types";
import { hostLabel, normalizeShortcut, normalizeWebUrl } from "./lib/urls";
import {
  changePin,
  destroyVault,
  hasVault,
  importMedia,
  kindFromFile,
  loadItems,
  readBlob,
  readThumb,
  removeItem,
  saveLink,
  saveNote,
  setupVault,
  unlockVault,
  VaultError,
} from "./lib/vault";

type Tab = "photos" | "videos" | "apps" | "notes" | "more";
type Phase = "loading" | "setup" | "locked" | "open";

interface ViewerState {
  item: VaultItem;
  url: string;
}

interface RunnerState {
  item: VaultItem;
}

const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "photos", label: "عکس", icon: "▣" },
  { id: "videos", label: "ویدیو", icon: "▶" },
  { id: "apps", label: "برنامه‌ها", icon: "⌘" },
  { id: "notes", label: "یادداشت", icon: "✎" },
  { id: "more", label: "بیشتر", icon: "☰" },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "کاری انجام نشد.";
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [setupStep, setSetupStep] = useState<"create" | "confirm">("create");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("photos");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<VaultItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [toast, setToast] = useState("");
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [runner, setRunner] = useState<RunnerState | null>(null);
  const [sheet, setSheet] = useState<"webapp" | "shortcut" | "note" | "pin" | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftUrl, setDraftUrl] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [editingNote, setEditingNote] = useState<VaultItem | null>(null);
  const [currentPin, setCurrentPin] = useState("");
  const [nextPin, setNextPin] = useState("");
  const keyRef = useRef<CryptoKey | null>(null);
  const pickingRef = useRef(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(""), 4200);
  }, []);

  const lock = useCallback(() => {
    keyRef.current = null;
    setItems([]);
    setThumbs((current) => {
      Object.values(current).forEach((url) => URL.revokeObjectURL(url));
      return {};
    });
    setViewer((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    setRunner(null);
    setSheet(null);
    setPin("");
    setError("");
    setPhase("locked");
  }, []);

  const refresh = useCallback(async (key: CryptoKey) => {
    const next = await loadItems(key);
    setItems(next);
    const media = next.filter((item) => item.hasThumb);
    const loaded: Record<string, string> = {};
    for (const item of media) {
      const blob = await readThumb(key, item.id);
      if (blob) loaded[item.id] = URL.createObjectURL(blob);
    }
    setThumbs((current) => {
      Object.values(current).forEach((url) => URL.revokeObjectURL(url));
      return loaded;
    });
  }, []);

  useEffect(() => {
    hasVault()
      .then((exists) => setPhase(exists ? "locked" : "setup"))
      .catch(() => {
        setError("حافظهٔ مرورگر در دسترس نیست.");
        setPhase("setup");
      });
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && keyRef.current && !pickingRef.current) lock();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [lock]);

  const filtered = useMemo(() => {
    const needle = query.trim();
    if (!needle) return items;
    return items.filter((item) => `${item.meta.name} ${item.meta.body ?? ""} ${item.meta.url ?? ""}`.includes(needle));
  }, [items, query]);

  const photos = filtered.filter((item) => item.kind === "photo");
  const videos = filtered.filter((item) => item.kind === "video");
  const files = filtered.filter((item) => item.kind === "file");
  const notes = filtered.filter((item) => item.kind === "note");
  const apps = filtered.filter((item) => item.kind === "webapp" || item.kind === "shortcut");

  const finishSetup = async () => {
    if (setupStep === "create") {
      if (!isValidPin(pin)) {
        setError("رمز باید ۴ تا ۸ رقم باشد.");
        return;
      }
      setConfirmPin(pin);
      setPin("");
      setSetupStep("confirm");
      setError("");
      return;
    }
    if (pin !== confirmPin) {
      setError("دو رمز یکی نیستند.");
      setPin("");
      return;
    }
    setBusy(true);
    try {
      const key = await setupVault(pin);
      keyRef.current = key;
      setPin("");
      setConfirmPin("");
      setPhase("open");
      await refresh(key);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const finishUnlock = async () => {
    if (!isValidPin(pin)) {
      setError("رمز باید ۴ تا ۸ رقم باشد.");
      return;
    }
    setBusy(true);
    try {
      const key = await unlockVault(pin);
      keyRef.current = key;
      setPin("");
      setError("");
      setPhase("open");
      await refresh(key);
    } catch (err) {
      setError(messageOf(err));
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  const importFiles = async (fileList: FileList | null, forced?: ItemKind) => {
    const key = keyRef.current;
    if (!key || !fileList?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(fileList)) {
        if (file.size > MAX_FILE_BYTES) throw new VaultError(`${file.name} از ۴۰ مگابایت بزرگ‌تر است.`);
        await importMedia(key, file, forced ?? kindFromFile(file));
      }
      await refresh(key);
      showToast("به صندوق اضافه شد. نسخهٔ اصلی هنوز در گالری یا فایل‌ها مانده است.");
    } catch (err) {
      showToast(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const openMedia = async (item: VaultItem) => {
    const key = keyRef.current;
    if (!key) return;
    if (item.kind === "note") {
      setEditingNote(item);
      setDraftName(item.meta.title || item.meta.name);
      setDraftBody(item.meta.body ?? "");
      setSheet("note");
      return;
    }
    if (item.kind === "webapp") {
      setRunner({ item });
      return;
    }
    if (item.kind === "shortcut" && item.meta.url) {
      window.location.href = item.meta.url;
      return;
    }
    try {
      const { blob } = await readBlob(key, item.id);
      setViewer({ item, url: URL.createObjectURL(blob) });
    } catch (err) {
      showToast(messageOf(err));
    }
  };

  const deleteCurrent = async (item: VaultItem) => {
    const key = keyRef.current;
    if (!key) return;
    if (!window.confirm(`«${item.meta.name}» از صندوق حذف شود؟`)) return;
    await removeItem(item.id);
    if (viewer?.item.id === item.id) {
      URL.revokeObjectURL(viewer.url);
      setViewer(null);
    }
    await refresh(key);
    showToast("حذف شد.");
  };

  const submitLink = async () => {
    const key = keyRef.current;
    if (!key || (sheet !== "webapp" && sheet !== "shortcut")) return;
    const url = sheet === "webapp" ? normalizeWebUrl(draftUrl) : normalizeShortcut(draftUrl);
    if (!url) {
      showToast(sheet === "webapp" ? "نشانی وب معتبر نیست." : "میانبر باید مثل maps:// باشد.");
      return;
    }
    await saveLink(key, sheet, draftName, url);
    setSheet(null);
    setDraftName("");
    setDraftUrl("");
    await refresh(key);
    showToast("ذخیره شد.");
  };

  const submitNote = async () => {
    const key = keyRef.current;
    if (!key) return;
    await saveNote(key, draftName, draftBody, editingNote?.id);
    setSheet(null);
    setEditingNote(null);
    setDraftName("");
    setDraftBody("");
    await refresh(key);
    showToast("یادداشت ذخیره شد.");
  };

  const submitPinChange = async () => {
    const key = keyRef.current;
    if (!key) return;
    if (!isValidPin(nextPin)) {
      showToast("رمز تازه باید ۴ تا ۸ رقم باشد.");
      return;
    }
    try {
      await changePin(key, currentPin, nextPin);
      setSheet(null);
      setCurrentPin("");
      setNextPin("");
      showToast("رمز عوض شد.");
    } catch (err) {
      showToast(messageOf(err));
    }
  };

  const downloadViewer = () => {
    if (!viewer) return;
    const link = document.createElement("a");
    link.href = viewer.url;
    link.download = viewer.item.meta.name;
    link.click();
  };

  if (phase === "loading") {
    return (
      <main className="lock-shell">
        <p className="lede">در حال آماده‌سازی صندوق…</p>
      </main>
    );
  }

  if (phase === "setup" || phase === "locked") {
    const setup = phase === "setup";
    return (
      <main className="lock-shell">
        <div className="brand-mark" aria-hidden="true">
          ⌂
        </div>
        <p className="eyebrow">صندوق خصوصی</p>
        <h1>{setup ? (setupStep === "create" ? "یک رمز بسازید" : "رمز را دوباره وارد کنید") : "صندوق قفل است"}</h1>
        <p className="lede">
          {setup
            ? "عکس، ویدیو، فایل و وب‌اپ‌ها پشت این رمز می‌مانند. اگر رمز را فراموش کنید، محتوا قابل بازیابی نیست."
            : "برای دیدن محتوای مخفی، رمز صندوق را وارد کنید."}
        </p>
        <PinPad
          value={pin}
          maxLength={PIN_MAX}
          disabled={busy}
          onChange={setPin}
          onSubmit={setup ? finishSetup : finishUnlock}
        />
        {error ? <p className="error-text">{error}</p> : null}
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">صندوق خصوصی</p>
          <h1>{TABS.find((item) => item.id === tab)?.label}</h1>
        </div>
        <div className="topbar-actions">
          <button type="button" className="icon-btn" onClick={lock} aria-label="قفل کردن">
            قفل
          </button>
        </div>
      </header>

      <input
        className="search-field"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="جستجو در صندوق"
        aria-label="جستجو در صندوق"
      />

      {tab === "photos" ? (
        <section>
          <p className="section-label">{faDigits(photos.length)} عکس</p>
          <button
            type="button"
            className="primary-btn"
            disabled={busy}
            onClick={() => {
              pickingRef.current = true;
              photoInput.current?.click();
            }}
          >
            افزودن عکس
          </button>
          <input
            ref={photoInput}
            className="file-input"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => {
              pickingRef.current = false;
              void importFiles(event.target.files, "photo");
              event.target.value = "";
            }}
          />
          {photos.length === 0 ? (
            <div className="empty">
              <h2>هنوز عکسی نیست</h2>
              <p className="muted">عکس‌های شخصی را اینجا نگه دارید. بعد از انتقال، نسخهٔ گالری را خودتان پاک کنید.</p>
            </div>
          ) : (
            <div className="media-grid" style={{ marginTop: 12 }}>
              {photos.map((item) => (
                <button key={item.id} type="button" className="media-tile" onClick={() => void openMedia(item)}>
                  {thumbs[item.id] ? <img src={thumbs[item.id]} alt={item.meta.name} /> : <span className="media-fallback">{item.meta.name}</span>}
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "videos" ? (
        <section>
          <p className="section-label">{faDigits(videos.length)} ویدیو</p>
          <button
            type="button"
            className="primary-btn"
            disabled={busy}
            onClick={() => {
              pickingRef.current = true;
              videoInput.current?.click();
            }}
          >
            افزودن ویدیو
          </button>
          <input
            ref={videoInput}
            className="file-input"
            type="file"
            accept="video/*"
            multiple
            onChange={(event) => {
              pickingRef.current = false;
              void importFiles(event.target.files, "video");
              event.target.value = "";
            }}
          />
          {videos.length === 0 ? (
            <div className="empty">
              <h2>هنوز ویدیویی نیست</h2>
              <p className="muted">ویدیو تا ۴۰ مگابایت داخل صندوق رمز می‌شود و فقط بعد از باز کردن قفل پخش می‌شود.</p>
            </div>
          ) : (
            <div className="list" style={{ marginTop: 12 }}>
              {videos.map((item) => (
                <button key={item.id} type="button" className="list-row" onClick={() => void openMedia(item)}>
                  <span className="row-icon">▶</span>
                  <span>
                    <strong>{item.meta.name}</strong>
                    <small>
                      {formatBytes(item.size)} · {formatDate(item.createdAt)}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "apps" ? (
        <section className="stack">
          <div className="notice">
            آیفون به هیچ برنامه‌ای اجازه نمی‌دهد اپ‌های نصب‌شده یا آیکون وب‌اپ‌های صفحهٔ اصلی را مخفی کند یا آن‌ها را داخل برنامهٔ دیگر اجرا کند.
            اینجا می‌توانید نسخهٔ وب یک سرویس را داخل صندوق باز کنید، یا میانبری بسازید که همان اپ اصلی را روی گوشی باز کند.
          </div>
          <div className="stack">
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                setDraftName("");
                setDraftUrl("");
                setSheet("webapp");
              }}
            >
              افزودن وب‌اپ
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                setDraftName("");
                setDraftUrl("");
                setSheet("shortcut");
              }}
            >
              افزودن میانبر اپ
            </button>
          </div>
          {apps.length === 0 ? (
            <div className="empty">
              <h2>برنامه‌ای داخل صندوق نیست</h2>
              <p className="muted">نشانی وب‌اپی را که روی صفحهٔ اصلی گذاشته‌اید اینجا ذخیره کنید و بعد آیکون صفحهٔ اصلی را خودتان بردارید.</p>
            </div>
          ) : (
            <div className="list">
              {apps.map((item) => (
                <div key={item.id} className="list-row">
                  <button type="button" className="list-row" style={{ border: 0, padding: 0, background: "transparent" }} onClick={() => void openMedia(item)}>
                    <span className="row-icon">{item.kind === "webapp" ? "وب" : "↗"}</span>
                    <span>
                      <strong>{item.meta.name}</strong>
                      <small className={item.kind === "shortcut" ? "ltr-text" : undefined}>
                        {item.kind === "webapp" ? hostLabel(item.meta.url ?? "") : item.meta.url}
                      </small>
                    </span>
                  </button>
                  <button type="button" className="icon-btn" onClick={() => void deleteCurrent(item)} aria-label={`حذف ${item.meta.name}`}>
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "notes" ? (
        <section>
          <button
            type="button"
            className="primary-btn"
            onClick={() => {
              setEditingNote(null);
              setDraftName("");
              setDraftBody("");
              setSheet("note");
            }}
          >
            یادداشت تازه
          </button>
          {notes.length === 0 ? (
            <div className="empty">
              <h2>یادداشتی نیست</h2>
              <p className="muted">متن‌های شخصی فقط بعد از باز شدن قفل دیده می‌شوند.</p>
            </div>
          ) : (
            <div className="list" style={{ marginTop: 12 }}>
              {notes.map((item) => (
                <button key={item.id} type="button" className="list-row" onClick={() => void openMedia(item)}>
                  <span className="row-icon">✎</span>
                  <span>
                    <strong>{item.meta.name}</strong>
                    <small>{(item.meta.body ?? "").slice(0, 42) || "بدون متن"}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "more" ? (
        <section className="stack">
          <div className="card stack">
            <h2>فایل‌ها</h2>
            <button
              type="button"
              className="ghost-btn"
              disabled={busy}
              onClick={() => {
                pickingRef.current = true;
                fileInput.current?.click();
              }}
            >
              افزودن فایل
            </button>
            <input
              ref={fileInput}
              className="file-input"
              type="file"
              multiple
              onChange={(event) => {
                pickingRef.current = false;
                void importFiles(event.target.files);
                event.target.value = "";
              }}
            />
            {files.length === 0 ? <p className="muted">فایل دیگری ذخیره نشده است.</p> : null}
            {files.map((item) => (
              <button key={item.id} type="button" className="list-row" onClick={() => void openMedia(item)}>
                <span className="row-icon">▤</span>
                <span>
                  <strong>{item.meta.name}</strong>
                  <small>{formatBytes(item.size)}</small>
                </span>
              </button>
            ))}
          </div>

          <div className="card guide stack">
            <h2>روی آیفون چه کارهایی ممکن است</h2>
            <ol>
              <li>این صفحه را در سافاری باز کنید، اشتراک‌گذاری را بزنید و «افزودن به صفحه اصلی» را انتخاب کنید.</li>
              <li>عکس و ویدیو را به صندوق بیاورید و بعد نسخهٔ اصلی را از گالری پاک کنید. برنامه به گالری دسترسی نوشتن ندارد.</li>
              <li>برای برداشتن آیکون یک اپ از صفحهٔ اصلی: روی آیکون نگه دارید، «حذف برنامه» و بعد «حذف از صفحه اصلی» را بزنید. اپ در کتابخانهٔ برنامه‌ها می‌ماند.</li>
              <li>وب‌اپی را که روی صفحهٔ اصلی است با نشانی‌اش اینجا اضافه کنید و آیکون صفحهٔ اصلی را پاک کنید.</li>
            </ol>
          </div>

          <button type="button" className="ghost-btn" onClick={() => setSheet("pin")}>
            تغییر رمز
          </button>
          <button
            type="button"
            className="danger-btn"
            onClick={() => {
              if (!window.confirm("کل صندوق و رمز آن پاک شود؟ این کار برگشت ندارد.")) return;
              void destroyVault().then(() => {
                keyRef.current = null;
                setItems([]);
                setPhase("setup");
                setSetupStep("create");
                setPin("");
              });
            }}
          >
            پاک کردن صندوق
          </button>
        </section>
      ) : null}

      <nav className="tabbar" aria-label="بخش‌های صندوق">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tab === item.id ? "active" : ""}
            onClick={() => {
              setTab(item.id);
              setToast("");
            }}
          >
            <span aria-hidden="true">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>

      {sheet === "webapp" || sheet === "shortcut" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
          <div className="sheet-card">
            <h2 id="sheet-title">{sheet === "webapp" ? "وب‌اپ تازه" : "میانبر اپ"}</h2>
            <label className="field">
              نام
              <input className="text-field" value={draftName} onChange={(event) => setDraftName(event.target.value)} />
            </label>
            <label className="field">
              {sheet === "webapp" ? "نشانی وب" : "میانبر، مثل maps://"}
              <input
                className="text-field"
                value={draftUrl}
                onChange={(event) => setDraftUrl(event.target.value)}
                inputMode="url"
                autoCapitalize="off"
              />
            </label>
            <button type="button" className="primary-btn" onClick={() => void submitLink()}>
              ذخیره
            </button>
            <button type="button" className="ghost-btn" onClick={() => setSheet(null)}>
              انصراف
            </button>
          </div>
        </div>
      ) : null}

      {sheet === "note" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="note-title">
          <div className="sheet-card">
            <h2 id="note-title">{editingNote ? "ویرایش یادداشت" : "یادداشت تازه"}</h2>
            <label className="field">
              عنوان
              <input className="text-field" value={draftName} onChange={(event) => setDraftName(event.target.value)} />
            </label>
            <label className="field">
              متن
              <textarea className="text-area" value={draftBody} onChange={(event) => setDraftBody(event.target.value)} />
            </label>
            <button type="button" className="primary-btn" onClick={() => void submitNote()}>
              ذخیره یادداشت
            </button>
            {editingNote ? (
              <button type="button" className="danger-btn" onClick={() => void deleteCurrent(editingNote).then(() => setSheet(null))}>
                حذف یادداشت
              </button>
            ) : null}
            <button type="button" className="ghost-btn" onClick={() => setSheet(null)}>
              انصراف
            </button>
          </div>
        </div>
      ) : null}

      {sheet === "pin" ? (
        <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="pin-title">
          <div className="sheet-card">
            <h2 id="pin-title">تغییر رمز</h2>
            <label className="field">
              رمز فعلی
              <input className="text-field" value={currentPin} onChange={(event) => setCurrentPin(event.target.value)} inputMode="numeric" />
            </label>
            <label className="field">
              رمز تازه
              <input className="text-field" value={nextPin} onChange={(event) => setNextPin(event.target.value)} inputMode="numeric" />
            </label>
            <button type="button" className="primary-btn" onClick={() => void submitPinChange()}>
              ذخیره رمز
            </button>
            <button type="button" className="ghost-btn" onClick={() => setSheet(null)}>
              انصراف
            </button>
          </div>
        </div>
      ) : null}

      {viewer ? (
        <div className="viewer">
          <div className="viewer-bar">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                URL.revokeObjectURL(viewer.url);
                setViewer(null);
              }}
            >
              بستن
            </button>
            <strong>{viewer.item.meta.name}</strong>
            <button type="button" className="ghost-btn" onClick={downloadViewer}>
              خروجی
            </button>
          </div>
          <div className="viewer-stage">
            {viewer.item.kind === "video" ? (
              <video src={viewer.url} controls playsInline />
            ) : viewer.item.kind === "photo" || viewer.item.meta.mime.startsWith("image/") ? (
              <img src={viewer.url} alt={viewer.item.meta.name} />
            ) : (
              <p className="muted">برای این فایل پیش‌نمایش نیست. از خروجی استفاده کنید.</p>
            )}
          </div>
          <div className="viewer-bar">
            <button type="button" className="danger-btn" onClick={() => void deleteCurrent(viewer.item)}>
              حذف از صندوق
            </button>
          </div>
        </div>
      ) : null}

      {runner?.item.meta.url ? (
        <div className="runner">
          <div className="runner-bar">
            <button type="button" className="ghost-btn" onClick={() => setRunner(null)}>
              بستن
            </button>
            <strong>{runner.item.meta.name}</strong>
            <a className="ghost-btn" href={runner.item.meta.url} target="_blank" rel="noreferrer">
              سافاری
            </a>
          </div>
          <iframe title={runner.item.meta.name} src={runner.item.meta.url} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" />
          <p className="runner-fallback muted">اگر صفحه خالی ماند، آن سایت اجازهٔ نمایش داخل برنامه را نداده است. از دکمهٔ سافاری استفاده کنید.</p>
        </div>
      ) : null}

      {toast && !viewer && !runner ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
