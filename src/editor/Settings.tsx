//! Einstellungs-Dialog: globale Tastenkombination und Auto-Update.

import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type UpdateInfo } from "../api";
import HotkeyChips from "../HotkeyChips";
import { accelToDisplay, interpretKey, isRiskyBareHotkey } from "../hotkey";
import { useT, tNodes, tErr, getLang, setLang, resetLang, LANG_NAMES, type Lang } from "../i18n";

interface Props {
  open: boolean;
  hotkey: string;
  defaultHotkey: string;
  /** Vom automatischen Start-Check gefundenes Update (wird angezeigt). */
  initialUpdate: UpdateInfo | null;
  onClose: () => void;
  onSaved: (accel: string) => void;
}

type UpdateStatus =
  | { kind: "idle" }
  | { kind: "none" }
  | { kind: "found"; update: UpdateInfo }
  | { kind: "error"; msg: string };

export default function SettingsDialog({
  open,
  hotkey,
  defaultHotkey,
  initialUpdate,
  onClose,
  onSaved,
}: Props) {
  const t = useT();

  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Gewählte Sprache ("auto" = Systemautomatik). */
  const [lang, setLangState] = useState<Lang | "auto">(getLang());

  const [updateUrl, setUpdateUrl] = useState("");
  const [version, setVersion] = useState("");
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ kind: "idle" });
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  /** Status des Auto-Downloads (Hintergrund-Ladung nach dem Finden). */
  const [dl, setDl] = useState<{
    phase: "loading" | "ready" | "error";
    msg?: string;
    done: number;
    total: number | null;
  }>({ phase: "loading", done: 0, total: null });

  const [autostart, setAutostart] = useState<{ enabled: boolean; path: string } | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [autostartMsg, setAutostartMsg] = useState<string | null>(null);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  // Beim Öffnen: Update-URL, Version und Autostart-Status laden,
  // Start-Check-Resultat übernehmen
  useEffect(() => {
    if (!open) return;
    api
      .getSettings()
      .then((s) => {
        setUpdateUrl(s.update_url);
        setVersion(s.version);
      })
      .catch(() => undefined);
    api
      .autostartStatus()
      .then(setAutostart)
      .catch((e) => setAutostartError(tErr(typeof e === "string" ? e : String(e))));
    if (initialUpdate) {
      setUpdateStatus({ kind: "found", update: initialUpdate });
    }
  }, [open, initialUpdate]);

  /** Autostart umschalten (Registry HKCU\...\Run, ohne Adminrechte). */
  const toggleAutostart = () => {
    if (!autostart || autostartBusy) return;
    setAutostartBusy(true);
    setAutostartMsg(null);
    setAutostartError(null);
    void (async () => {
      try {
        const enabled = await api.setAutostart(!autostart.enabled);
        setAutostart({ ...autostart, enabled });
        setAutostartMsg(
          enabled ? t("set.autostartEnabled") : t("set.autostartDisabled"),
        );
      } catch (e) {
        setAutostartError(tErr(typeof e === "string" ? e : String(e)));
      } finally {
        setAutostartBusy(false);
      }
    })();
  };

  // Auto-Download beobachten: Fortschritt, fertig oder Fehler.
  // Events können auch vor dem Öffnen des Dialogs angekommen sein – die
  // periodische Prüfung weiter unten heilt verpasste „ready"-Meldungen.
  useEffect(() => {
    if (updateStatus.kind !== "found") return;
    setDl(
      updateStatus.update.downloaded
        ? { phase: "ready", done: 0, total: null }
        : { phase: "loading", done: 0, total: null },
    );
    let dead = false;
    const unlisteners: Array<() => void> = [];
    const on = <T,>(evt: string, cb: (payload: T) => void) => {
      listen<T>(evt, (e) => {
        if (!dead) cb(e.payload);
      })
        .then((u) => {
          if (dead) u();
          else unlisteners.push(u);
        })
        .catch(() => undefined);
    };
    on<{ done: number; total: number | null }>("update:progress", (p) =>
      setDl((d) => (d.phase === "loading" ? { ...d, done: p.done, total: p.total ?? null } : d)),
    );
    on<{ version?: string }>("update:ready", () =>
      setDl({ phase: "ready", done: 0, total: null }),
    );
    on<{ message: string }>("update:error", (p) =>
      setDl({ phase: "error", msg: p.message, done: 0, total: null }),
    );
    return () => {
      dead = true;
      unlisteners.forEach((u) => u());
    };
  }, [updateStatus]);

  // Heal: solange „loading", alle2 s nachfragen (verpasste Events abfangen)
  useEffect(() => {
    if (updateStatus.kind !== "found" || dl.phase !== "loading" || installing) return;
    const id = window.setInterval(() => {
      api
        .checkForUpdate()
        .then((info) => {
          if (info?.downloaded) setDl({ phase: "ready", done: 0, total: null });
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(id);
  }, [updateStatus, dl.phase, installing]);

  const saveUrl = () => {
    void (async () => {
      try {
        await api.setUpdateUrl(updateUrl);
      } catch (err) {
        setUpdateStatus({ kind: "error", msg: tErr(typeof err === "string" ? err : String(err)) });
      }
    })();
  };

  const doCheck = () => {
    setChecking(true);
    setUpdateStatus({ kind: "idle" });
    void (async () => {
      try {
        await api.setUpdateUrl(updateUrl);
        const info = await api.checkForUpdate();
        setUpdateStatus(info ? { kind: "found", update: info } : { kind: "none" });
      } catch (err) {
        setUpdateStatus({ kind: "error", msg: tErr(typeof err === "string" ? err : String(err)) });
      } finally {
        setChecking(false);
      }
    })();
  };

  const doInstall = () => {
    setInstalling(true);
    void (async () => {
      try {
        await api.installUpdate();
        // Unter Windows kehrt das Kommando nicht zurück – die App wird
        // nach dem Installieren vom Installer neu gestartet.
      } catch (err) {
        setInstalling(false);
        setUpdateStatus({ kind: "error", msg: tErr(typeof err === "string" ? err : String(err)) });
      }
    })();
  };

  // Schließen mit Esc (wenn nicht gerade aufgenommen wird)
  useEffect(() => {
    if (!open || recording) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, recording, onClose]);

  // Aufnahme-Modus: Tastaturereignisse abfangen
  useEffect(() => {
    if (!open || !recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecording(false);
        setPending("");
        return;
      }

      const attempt = interpretKey(e);
      if (attempt.preview) {
        setPending(attempt.preview);
        return;
      }
      setRecording(false);
      setPending("");
      if (attempt.error) {
        setError(tErr(attempt.error));
        return;
      }
      if (!attempt.accel) return;

      const accel = attempt.accel;
      setError(null);
      setBusy(true);
      void (async () => {
        try {
          const saved = await api.setHotkey(accel);
          onSaved(saved);
        } catch (err) {
          setError(tErr(typeof err === "string" ? err : String(err)));
        } finally {
          setBusy(false);
        }
      })();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, recording, onSaved]);

  if (!open) return null;

  const reset = () => {
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const saved = await api.setHotkey(defaultHotkey);
        onSaved(saved);
      } catch (err) {
        setError(tErr(typeof err === "string" ? err : String(err)));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div
      className="settings-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="settings-card" role="dialog" aria-label={t("set.title")}>
        <header className="settings-head">
          <h2>{t("set.title")}</h2>
          <button type="button" className="tbtn" onClick={onClose} aria-label={t("common.close")}>
            ✕
          </button>
        </header>

        <div className="settings-row">
          <span className="settings-label">{t("set.hotkey")}</span>
          <div className="hotkey-row">
            <div className={`hotkey-pill ${recording ? "recording" : ""}`} aria-live="polite">
              {recording ? (
                pending || (
                  <>
                    {t("set.pressKey")} <span className="recording-dots">…</span>
                  </>
                )
              ) : (
                <HotkeyChips accel={hotkey} />
              )}
            </div>
            <button
              type="button"
              className={`tbtn ${recording ? "active" : ""}`}
              disabled={busy}
              onClick={() => {
                setRecording((r) => !r);
                setError(null);
                setPending("");
              }}
            >
              {recording ? t("common.cancel") : t("set.change")}
            </button>
            <button
              type="button"
              className="tbtn"
              disabled={busy || recording || hotkey === defaultHotkey}
              onClick={reset}
              title={t("set.defaultTitle", { key: accelToDisplay(defaultHotkey) })}
            >
              {t("set.default")}
            </button>
          </div>
        </div>

        {error && (
          <p className="settings-error" role="alert">
            {error}
          </p>
        )}

        {!recording && isRiskyBareHotkey(hotkey) && (
          <p className="settings-warn" role="status">{t("set.hotkeyWarning")}</p>
        )}

        <p className="hint">{tNodes("set.hotkeyHint")}</p>

        <hr className="settings-sep" />

        <div className="settings-row">
          <span className="settings-label">{t("set.update")}</span>
          <div className="hotkey-row">
            <input
              type="url"
              className="settings-url"
              placeholder="https://…/update.json"
              value={updateUrl}
              spellCheck={false}
              disabled={installing}
              onChange={(e) => setUpdateUrl(e.target.value)}
              onBlur={saveUrl}
            />
            <button
              type="button"
              className="tbtn"
              disabled={checking || installing}
              onClick={doCheck}
            >
              {checking ? t("set.checking") : t("set.check")}
            </button>
          </div>
        </div>

        {updateStatus.kind === "found" && (
          <div className="update-box">
            <div className="update-title">
              {t("set.updateFound", { v: updateStatus.update.version })}
              {version ? t("set.updateCurrent", { v: version }) : ""}
            </div>
            {updateStatus.update.notes && (
              <p className="update-notes">{updateStatus.update.notes}</p>
            )}
            {installing ? (
              <p className="update-progress">
                {t("set.installing")}
                <br />
                {t("set.installingHint")}
              </p>
            ) : dl.phase === "loading" ? (
              <p className="update-progress">
                {t("set.downloading")}
                {dl.total ? ` ${Math.round((dl.done / dl.total) * 100)} %` : ""}
              </p>
            ) : dl.phase === "error" ? (
              <div className="update-actions">
                <p className="settings-error">
                  {t("set.downloadFailed", { msg: tErr(dl.msg ?? "") })}
                </p>
                <button type="button" className="tbtn" disabled={checking} onClick={doCheck}>
                  {t("set.retry")}
                </button>
              </div>
            ) : (
              <button type="button" className="tbtn primary" onClick={doInstall}>
                {t("set.install")}
              </button>
            )}
          </div>
        )}

        {updateStatus.kind === "none" && (
          <p className="update-none">
            {t("set.upToDate")}
            {version ? t("set.upToDateVersion", { v: version }) : ""}.
          </p>
        )}

        {updateStatus.kind === "error" && (
          <p className="settings-error" role="alert">
            {updateStatus.msg}
          </p>
        )}

        <hr className="settings-sep" />

        <div className="settings-row">
          <span className="settings-label">{t("set.language")}</span>
          <div className="hotkey-row">
            <select
              className="settings-url"
              value={lang}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "auto") {
                  resetLang();
                  setLangState("auto");
                } else {
                  setLang(v as Lang);
                  setLangState(v as Lang);
                }
              }}
            >
              <option value="auto">{t("set.langAuto")}</option>
              <option value="de">{LANG_NAMES.de}</option>
              <option value="en">{LANG_NAMES.en}</option>
              <option value="es">{LANG_NAMES.es}</option>
            </select>
          </div>
        </div>

        <hr className="settings-sep" />

        <div className="settings-row">
          <span className="settings-label">{t("set.autostart")}</span>
          <div className="autostart-row">
            <button
              type="button"
              className={`switch ${autostart?.enabled ? "on" : ""}`}
              role="switch"
              aria-checked={autostart?.enabled ?? false}
              aria-label={t("set.autostartOff")}
              disabled={!autostart || autostartBusy}
              onClick={toggleAutostart}
            >
              <span className="knob" />
            </button>
            <span className="autostart-text">
              {autostart?.enabled ? t("set.autostartOn") : t("set.autostartOff")}
            </span>
          </div>
          {autostart?.enabled && (
            <p className="autostart-path">
              {t("set.autostartPath", { path: autostart.path })}
            </p>
          )}
          {autostartMsg && <p className="update-none">{autostartMsg}</p>}
          {autostartError && (
            <p className="settings-error" role="alert">
              {autostartError}
            </p>
          )}
        </div>

        <p className="hint">{tNodes("set.updateHint", { v: version || "..." })}</p>
      </div>
    </div>
  );
}
