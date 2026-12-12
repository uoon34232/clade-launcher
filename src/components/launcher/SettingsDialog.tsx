import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatGigabytes } from "@/features/launcher/profileUi";
import { LANGUAGE_NAMES, LOCALES, useLocale, useT } from "@/lib/i18n";
import { describeError, errorCode } from "@/lib/i18n/errors";
import { chooseLanguage } from "@/lib/i18n/language";
import {
  resetUiSettings,
  saveBehavior,
  saveMemory,
  saveTheme,
  type SaveResult,
  type ThemeMode,
} from "@/lib/settings/uiSettings";
import { useUiSettings } from "@/lib/settings/useUiSettings";
import { playSound, sound } from "@/lib/sound/soundService";
import { supportApi, type SupportApi, type UpdateProgress } from "@/lib/support/api";
import { cn } from "@/lib/utils";
import { CatEgg } from "./CatEgg";
import { Modal, ModalHeader } from "./Modal";
import {
  BUTTON_SMALL_DANGER,
  BUTTON_SMALL_PRIMARY,
  BUTTON_SMALL_QUIET,
  BUTTON_SMALL_SOFT,
  BUTTON_SOFT,
} from "./modalStyles";
import { Segmented } from "./Segmented";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Injectable for tests; the real backend by default. */
  support?: SupportApi;
}

function SettingSwitch({
  labelId,
  label,
  checked,
  disabled,
  saving = false,
  onClick,
}: {
  labelId: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  saving?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span id={labelId} className="text-graphite text-[0.875rem]">
        {label}
      </span>
      <button
        type="button"
        role="switch"
        disabled={disabled}
        aria-busy={saving || undefined}
        aria-disabled={saving || undefined}
        aria-checked={checked}
        aria-labelledby={labelId}
        onClick={onClick}
        className={`dock-item focus-visible:ring-ring focus-visible:ring-offset-card relative h-7 w-12 shrink-0 cursor-default rounded-full border outline-hidden transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 aria-disabled:opacity-50 ${checked ? "border-clay bg-clay" : "border-sand-border bg-sand"}`}
      >
        <span
          aria-hidden
          className={`ease-out-soft absolute top-[calc(0.25rem-1px)] left-[calc(0.25rem-1px)] size-5 rounded-full shadow-sm transition-transform duration-200 ${checked ? "translate-x-5 bg-[#fbf6ee]" : "bg-ink-muted"}`}
        />
      </button>
    </div>
  );
}

const VALUE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

type UpdateUiState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up_to_date" }
  | { kind: "available"; latestVersion: string; canInstall: boolean; assetSize: number | null }
  | {
      kind: "working";
      stage: "downloading" | "verifying" | "extracting";
      version: string;
      bytesDone: number;
      bytesTotal: number;
    }
  | { kind: "ready"; version: string; error?: unknown }
  | { kind: "applying"; version: string }
  | { kind: "error"; error: unknown };

function applyUpdateProgress(
  prev: UpdateUiState,
  p: UpdateProgress,
  allowWorking: boolean,
): UpdateUiState {
  if (p.stage === "idle") {
    return prev.kind === "working" || prev.kind === "applying" ? { kind: "idle" } : prev;
  }
  if (p.stage === "downloading" || p.stage === "verifying" || p.stage === "extracting") {
    if (!allowWorking) return prev;
    return {
      kind: "working",
      stage: p.stage,
      version: p.version ?? (prev.kind === "working" ? prev.version : ""),
      bytesDone: p.bytesDone,
      bytesTotal: p.bytesTotal,
    };
  }
  if (p.stage === "ready") {
    return {
      kind: "ready",
      version: p.version ?? (prev.kind === "working" || prev.kind === "ready" ? prev.version : ""),
      error: prev.kind === "ready" ? prev.error : undefined,
    };
  }
  if (p.stage === "applying") {
    return {
      kind: "applying",
      version: p.version ?? (prev.kind === "ready" || prev.kind === "applying" ? prev.version : ""),
    };
  }
  return prev;
}

/**
 * Minimalist launcher settings: one compact sheet with Language, Theme, Sounds, Memory, launch behavior, and quiet
 * actions for the Clade folder and manual update checks. Safe automatic defaults handle the rest.
 */
export function SettingsDialog({ open, onOpenChange, support = supportApi }: Props) {
  const t = useT();
  const locale = useLocale();
  const ui = useUiSettings();
  const [soundState, setSoundState] = useState(() => sound.getSettings());
  const [draftMem, setDraftMem] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<UpdateUiState>({ kind: "idle" });
  const [cancellingUpdate, setCancellingUpdate] = useState(false);
  const [retiredCount, setRetiredCount] = useState(0);
  const [confirmAction, setConfirmAction] = useState<"retired" | "reset" | null>(null);
  const [supportBusy, setSupportBusy] = useState<
    "diagnostics" | "retired" | "reset" | "launch" | null
  >(null);
  const [diagnosticsName, setDiagnosticsName] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    setDraftMem(null);
    setError(null);
    setCancellingUpdate(false);
    setConfirmAction(null);
    setSupportBusy(null);
    setDiagnosticsName(null);
    if (!open) setRetiredCount(0);
    setUpdateState((prev) =>
      prev.kind === "ready" ? { kind: "ready", version: prev.version } : { kind: "idle" },
    );
  }

  useEffect(() => sound.subscribe(setSoundState), []);

  const openRef = useRef(open);
  const saveSeqRef = useRef(0);
  const supportSeqRef = useRef(0);
  const dragSeqRef = useRef(0);
  const draftMemRef = useRef<number | null>(null);
  const inFlightMemoryRef = useRef<number | null | undefined>(undefined);
  const folderInFlightRef = useRef(false);
  const logsInFlightRef = useRef(false);

  const updateSeqRef = useRef(0);
  const checkingActiveRef = useRef(false);
  const installActiveRef = useRef(false);
  const cancellingRef = useRef(false);
  const applyActiveRef = useRef(false);
  const pendingUpdateFocusRef = useRef(false);

  const checkUpdatesRef = useRef<HTMLButtonElement>(null);
  const moreActionsRef = useRef<HTMLButtonElement>(null);
  const installUpdateRef = useRef<HTMLButtonElement>(null);
  const openReleaseRef = useRef<HTMLButtonElement>(null);
  const cancelUpdateRef = useRef<HTMLButtonElement>(null);
  const restartUpdateRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    openRef.current = open;
    saveSeqRef.current += 1;
    supportSeqRef.current += 1;
    updateSeqRef.current += 1;
    if (!open) {
      dragSeqRef.current += 1;
      draftMemRef.current = null;
      inFlightMemoryRef.current = undefined;
      folderInFlightRef.current = false;
      logsInFlightRef.current = false;
      checkingActiveRef.current = false;
      installActiveRef.current = false;
      cancellingRef.current = false;
      applyActiveRef.current = false;
      pendingUpdateFocusRef.current = false;
    }
    return () => {
      openRef.current = false;
      saveSeqRef.current += 1;
      supportSeqRef.current += 1;
      updateSeqRef.current += 1;
      dragSeqRef.current += 1;
      draftMemRef.current = null;
      inFlightMemoryRef.current = undefined;
      folderInFlightRef.current = false;
      logsInFlightRef.current = false;
      checkingActiveRef.current = false;
      installActiveRef.current = false;
      cancellingRef.current = false;
      applyActiveRef.current = false;
      pendingUpdateFocusRef.current = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !support.retiredVaultsCount) return;
    let cancelled = false;
    void support.retiredVaultsCount().then(
      (n) => {
        if (!cancelled && Number.isFinite(n)) setRetiredCount(Math.max(0, Math.floor(n)));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [open, support]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let sawProgressEvent = false;
    const seqAtOpen = updateSeqRef.current;

    const init = async () => {
      if (support.onUpdateProgress) {
        try {
          const stop = await support.onUpdateProgress((p) => {
            if (cancelled) return;
            if (p.stage === "idle" || p.stage === "ready" || p.stage === "applying") {
              sawProgressEvent = true;
              if (p.stage === "ready" || p.stage === "applying") {
                updateSeqRef.current += 1;
              }
              if (installActiveRef.current || applyActiveRef.current) {
                pendingUpdateFocusRef.current = true;
              }
              installActiveRef.current = false;
              applyActiveRef.current = p.stage === "applying";
              cancellingRef.current = false;
              setCancellingUpdate(false);
            } else if (installActiveRef.current) {
              sawProgressEvent = true;
            }
            setUpdateState((prev) => applyUpdateProgress(prev, p, installActiveRef.current));
          });
          if (cancelled) {
            stop();
            return;
          }
          unlisten = stop;
        } catch {
          // ignore listener registration failure
        }
      }
      if (cancelled || !support.getUpdateStatus) return;
      try {
        const p = await support.getUpdateStatus();
        if (cancelled || sawProgressEvent || updateSeqRef.current !== seqAtOpen) return;
        if (p.stage === "downloading" || p.stage === "verifying" || p.stage === "extracting") {
          installActiveRef.current = true;
        } else if (p.stage === "applying") {
          applyActiveRef.current = true;
        }
        if (p.stage !== "idle") {
          setUpdateState((prev) => applyUpdateProgress(prev, p, true));
        }
      } catch {
        // ignore status fetch failure
      }
    };

    void init();

    return () => {
      cancelled = true;
      updateSeqRef.current += 1;
      unlisten?.();
    };
  }, [open, support]);

  const updateBusy = updateState.kind === "working" || updateState.kind === "applying";
  const anyBusy = updateBusy || supportBusy !== null;
  const updateStage = updateState.kind === "working" ? updateState.stage : null;

  useEffect(() => {
    if (
      !open ||
      !pendingUpdateFocusRef.current ||
      updateState.kind === "checking" ||
      updateState.kind === "applying" ||
      (updateState.kind === "working" && updateStage === "extracting") ||
      cancellingUpdate
    ) {
      return;
    }
    const target = [
      installUpdateRef.current,
      openReleaseRef.current,
      restartUpdateRef.current,
      cancelUpdateRef.current,
      checkUpdatesRef.current,
      doneRef.current,
    ].find((el): el is HTMLButtonElement => el !== null && !el.disabled);
    if (!target) return;
    pendingUpdateFocusRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    target.focus();
  }, [open, updateState.kind, updateStage, cancellingUpdate]);

  const close = (next: boolean) => {
    if (!next) {
      if (anyBusy) return;
      setError(null);
      setConfirmAction(null);
      setDiagnosticsName(null);
      if (updateState.kind !== "ready") {
        setUpdateState({ kind: "idle" });
      }
    }
    onOpenChange(next);
  };

  const reportSave = (seq: number, r: SaveResult) => {
    if (!openRef.current || saveSeqRef.current !== seq) return;
    setError(r.ok ? null : describeError("settings", r.error));
  };

  const minimizeOnLaunch = ui.onLaunch === "minimize";
  const toggleMinimizeOnLaunch = () => {
    if (anyBusy) return;
    playSound("select");
    const seq = ++supportSeqRef.current;
    setError(null);
    setSupportBusy("launch");
    // The settings store stays authoritative: a failed save never flips the switch.
    void saveBehavior({ onLaunch: minimizeOnLaunch ? "keep_open" : "minimize" }).then((result) => {
      if (!openRef.current || supportSeqRef.current !== seq) return;
      setSupportBusy(null);
      setError(result.ok ? null : describeError("settings", result.error));
    });
  };

  const { min, max, auto } = ui.memory;
  const isAutoMemory = ui.memoryMb === null && draftMem === null;
  const effectiveSavedMb = ui.memoryMb ?? auto;
  const memValue = Math.min(max, Math.max(min, draftMem ?? effectiveSavedMb));

  const commitMemory = (rawMb: number) => {
    if (anyBusy || draftMemRef.current === null || !Number.isFinite(rawMb)) return;
    const mb = Math.min(max, Math.max(min, rawMb));
    if (mb === effectiveSavedMb && inFlightMemoryRef.current === undefined) {
      draftMemRef.current = null;
      setDraftMem(null);
      return;
    }
    if (inFlightMemoryRef.current === mb) return;
    const seq = ++saveSeqRef.current;
    const dragSeq = dragSeqRef.current;
    inFlightMemoryRef.current = mb;
    setError(null);
    void saveMemory(mb).then((r) => {
      if (!openRef.current || saveSeqRef.current !== seq) return;
      inFlightMemoryRef.current = undefined;
      if (dragSeqRef.current === dragSeq) {
        draftMemRef.current = null;
        setDraftMem(null);
      }
      setError(r.ok ? null : describeError("settings", r.error));
    });
  };

  const resetMemoryToAuto = () => {
    if (anyBusy || isAutoMemory) return;
    playSound("click");
    dragSeqRef.current += 1;
    draftMemRef.current = null;
    inFlightMemoryRef.current = null;
    setDraftMem(null);
    setError(null);
    const seq = ++saveSeqRef.current;
    void saveMemory(null).then((r) => {
      if (!openRef.current || saveSeqRef.current !== seq) return;
      inFlightMemoryRef.current = undefined;
      setError(r.ok ? null : describeError("settings", r.error));
    });
  };

  const openCladeFolder = () => {
    if (anyBusy || folderInFlightRef.current) return;
    folderInFlightRef.current = true;
    playSound("click");
    setError(null);
    const seq = ++saveSeqRef.current;
    support.openCladeFolder().then(
      () => {
        folderInFlightRef.current = false;
      },
      (e: unknown) => {
        folderInFlightRef.current = false;
        if (!openRef.current || saveSeqRef.current !== seq) return;
        setError(describeError("settings", e));
      },
    );
  };

  const openLogsFolder = () => {
    if (anyBusy || logsInFlightRef.current) return;
    logsInFlightRef.current = true;
    playSound("click");
    setError(null);
    const seq = ++saveSeqRef.current;
    support.openLogsFolder().then(
      () => {
        logsInFlightRef.current = false;
      },
      (e: unknown) => {
        logsInFlightRef.current = false;
        if (!openRef.current || saveSeqRef.current !== seq) return;
        setError(describeError("settings", e));
      },
    );
  };

  const exportDiagnostics = () => {
    if (anyBusy) return;
    playSound("click");
    const seq = ++supportSeqRef.current;
    setConfirmAction(null);
    setDiagnosticsName(null);
    setError(null);
    setSupportBusy("diagnostics");
    support.exportDiagnostics().then(
      (res) => {
        if (!openRef.current || supportSeqRef.current !== seq) return;
        setSupportBusy(null);
        setDiagnosticsName(res.name);
      },
      (e: unknown) => {
        if (!openRef.current || supportSeqRef.current !== seq) return;
        setSupportBusy(null);
        setError(describeError("settings", e));
      },
    );
  };

  const confirmDeleteRetiredVaults = () => {
    if (anyBusy || !support.clearRetiredVaults) return;
    playSound("click");
    const seq = ++supportSeqRef.current;
    setError(null);
    setSupportBusy("retired");
    support.clearRetiredVaults().then(
      () => {
        if (!openRef.current || supportSeqRef.current !== seq) return;
        setSupportBusy(null);
        setConfirmAction(null);
        setRetiredCount(0);
        moreActionsRef.current?.focus();
      },
      (e: unknown) => {
        if (!openRef.current || supportSeqRef.current !== seq) return;
        setSupportBusy(null);
        setConfirmAction(null);
        setError(describeError("settings", e));
        moreActionsRef.current?.focus();
      },
    );
  };

  const confirmResetSettings = () => {
    if (anyBusy) return;
    playSound("click");
    const seq = ++supportSeqRef.current;
    dragSeqRef.current += 1;
    draftMemRef.current = null;
    inFlightMemoryRef.current = undefined;
    setDraftMem(null);
    setError(null);
    setSupportBusy("reset");
    sound.setSettings({ enabled: true, volume: 0.5 });
    void resetUiSettings().then((r) => {
      if (!openRef.current || supportSeqRef.current !== seq) return;
      setSupportBusy(null);
      setConfirmAction(null);
      setError(r.ok ? null : describeError("settings", r.error));
      moreActionsRef.current?.focus();
    });
  };

  const checkUpdates = () => {
    if (
      !support.checkForUpdates ||
      checkingActiveRef.current ||
      updateState.kind === "checking" ||
      anyBusy ||
      installActiveRef.current ||
      applyActiveRef.current
    ) {
      return;
    }
    const seq = ++updateSeqRef.current;
    checkingActiveRef.current = true;
    pendingUpdateFocusRef.current = true;
    playSound("click");
    setError(null);
    setUpdateState({ kind: "checking" });
    void support.checkForUpdates().then(
      (res) => {
        if (!openRef.current || updateSeqRef.current !== seq) return;
        checkingActiveRef.current = false;
        if (res.status === "update_available" && res.latestVersion) {
          setUpdateState({
            kind: "available",
            latestVersion: res.latestVersion,
            canInstall: Boolean(res.canInstall),
            assetSize: res.assetSize ?? null,
          });
        } else {
          setUpdateState({ kind: "up_to_date" });
        }
      },
      (e: unknown) => {
        if (!openRef.current || updateSeqRef.current !== seq) return;
        checkingActiveRef.current = false;
        setUpdateState({ kind: "error", error: e });
      },
    );
  };

  const openRelease = (tag: string) => {
    if (!support.openReleasePage || anyBusy || installActiveRef.current || applyActiveRef.current)
      return;
    const seq = ++updateSeqRef.current;
    checkingActiveRef.current = false;
    playSound("click");
    void support.openReleasePage(tag).catch((e: unknown) => {
      if (!openRef.current || updateSeqRef.current !== seq) return;
      setUpdateState({ kind: "error", error: e });
    });
  };

  const installUpdate = () => {
    if (
      installActiveRef.current ||
      applyActiveRef.current ||
      updateState.kind !== "available" ||
      !support.installUpdate ||
      anyBusy
    ) {
      return;
    }
    const seq = ++updateSeqRef.current;
    const { latestVersion, canInstall, assetSize } = updateState;
    checkingActiveRef.current = false;
    installActiveRef.current = true;
    cancellingRef.current = false;
    pendingUpdateFocusRef.current = true;
    playSound("click");
    setCancellingUpdate(false);
    setUpdateState({
      kind: "working",
      stage: "downloading",
      version: latestVersion,
      bytesDone: 0,
      bytesTotal: assetSize ?? 0,
    });
    void support.installUpdate(latestVersion).then(
      (res) => {
        if (!openRef.current || updateSeqRef.current !== seq) return;
        installActiveRef.current = false;
        cancellingRef.current = false;
        pendingUpdateFocusRef.current = true;
        setCancellingUpdate(false);
        if (res.stage === "ready") {
          setUpdateState({ kind: "ready", version: res.version ?? latestVersion });
        } else {
          setUpdateState({ kind: "available", latestVersion, canInstall, assetSize });
        }
      },
      (e: unknown) => {
        if (!openRef.current || updateSeqRef.current !== seq) return;
        installActiveRef.current = false;
        cancellingRef.current = false;
        pendingUpdateFocusRef.current = true;
        setCancellingUpdate(false);
        if (errorCode(e) === "update_cancelled") {
          setUpdateState({ kind: "available", latestVersion, canInstall, assetSize });
        } else {
          setUpdateState({ kind: "error", error: e });
        }
      },
    );
  };

  const cancelUpdate = () => {
    if (
      cancellingRef.current ||
      cancellingUpdate ||
      updateState.kind !== "working" ||
      updateState.stage === "extracting" ||
      !support.cancelUpdate
    ) {
      return;
    }
    const seq = updateSeqRef.current;
    cancellingRef.current = true;
    pendingUpdateFocusRef.current = true;
    playSound("click");
    setCancellingUpdate(true);
    void support.cancelUpdate().catch(() => {
      if (!openRef.current || updateSeqRef.current !== seq) return;
      cancellingRef.current = false;
      setCancellingUpdate(false);
    });
  };

  const restartToUpdate = () => {
    if (
      applyActiveRef.current ||
      installActiveRef.current ||
      updateState.kind !== "ready" ||
      !support.applyStagedUpdate
    ) {
      return;
    }
    const seq = ++updateSeqRef.current;
    const { version } = updateState;
    checkingActiveRef.current = false;
    applyActiveRef.current = true;
    pendingUpdateFocusRef.current = true;
    playSound("click");
    setUpdateState({ kind: "applying", version });
    void support.applyStagedUpdate().catch((e: unknown) => {
      if (!openRef.current || updateSeqRef.current !== seq) return;
      applyActiveRef.current = false;
      pendingUpdateFocusRef.current = true;
      const code = errorCode(e);
      if (
        code === "update_game_running" ||
        code === "update_prepare_running" ||
        code === "update_install_failed"
      ) {
        setUpdateState({ kind: "ready", version, error: e });
      } else {
        setUpdateState({ kind: "error", error: e });
      }
    });
  };

  const downloadPercent =
    updateState.kind === "working" &&
    updateState.stage === "downloading" &&
    updateState.bytesTotal > 0
      ? Math.min(100, Math.round((updateState.bytesDone / updateState.bytesTotal) * 100))
      : null;

  const updateErrorText =
    updateState.kind === "error"
      ? describeError("settings", updateState.error)
      : updateState.kind === "ready" && updateState.error
        ? describeError("settings", updateState.error)
        : null;

  const ver = ui.version.trim().replace(/^v/i, "");
  const idleUpdateLabel = ver
    ? t("settings.updateWithVersion", { version: ver })
    : t("settings.checkUpdates");

  return (
    <Modal
      open={open}
      onOpenChange={close}
      size="sm"
      className="!px-6 !py-5 sm:max-w-[26rem]"
      locked={anyBusy || confirmAction !== null}
    >
      <ModalHeader title={t("settings.title")} className="mb-3.5" />

      <div className="flex flex-col gap-3">
        {/* Language */}
        <div className="flex items-center justify-between gap-3">
          <span id="language-label" className="text-graphite text-[0.875rem]">
            {t("settings.language")}
          </span>
          <Segmented
            compact
            disabled={anyBusy}
            label={t("settings.language")}
            value={locale}
            onChange={(next) => {
              if (next === locale || anyBusy) return;
              playSound("select");
              setError(null);
              void chooseLanguage(next);
            }}
            options={LOCALES.map((l) => ({ value: l, label: LANGUAGE_NAMES[l] }))}
          />
        </div>

        {/* Theme */}
        <div className="flex items-center justify-between gap-3">
          <span id="theme-label" className="text-graphite text-[0.875rem]">
            {t("settings.theme")}
          </span>
          <Segmented<ThemeMode>
            compact
            disabled={anyBusy}
            label={t("settings.theme")}
            value={ui.theme}
            onChange={(mode) => {
              if (mode === ui.theme || anyBusy) return;
              playSound("select");
              const seq = ++saveSeqRef.current;
              setError(null);
              void saveTheme(mode).then((r) => reportSave(seq, r));
            }}
            options={[
              { value: "system", label: t("settings.theme.auto") },
              { value: "light", label: t("settings.theme.light") },
              { value: "dark", label: t("settings.theme.dark") },
            ]}
          />
        </div>

        <SettingSwitch
          labelId="sound-effects-label"
          label={t("settings.soundShort")}
          checked={soundState.enabled}
          disabled={anyBusy}
          onClick={() => {
            sound.setSettings({ enabled: !soundState.enabled });
            if (!soundState.enabled) playSound("select");
          }}
        />
        {/* Memory */}
        <div className="flex items-center justify-between gap-3 pt-0.5">
          <label htmlFor="memory-slider" className="text-graphite shrink-0 text-[0.875rem]">
            {t("settings.memory")}
          </label>
          <div className="flex max-w-[15.5rem] min-w-0 flex-1 items-center gap-2">
            <input
              id="memory-slider"
              type="range"
              min={min}
              max={max}
              step={256}
              disabled={anyBusy}
              value={memValue}
              onChange={(e) => {
                const next = Number(e.target.value);
                dragSeqRef.current += 1;
                draftMemRef.current = next;
                setDraftMem(next);
                setError(null);
              }}
              onPointerUp={(e) => commitMemory(Number(e.currentTarget.value))}
              onKeyUp={(e) => {
                if (VALUE_KEYS.has(e.key)) commitMemory(Number(e.currentTarget.value));
              }}
              onBlur={(e) => commitMemory(Number(e.currentTarget.value))}
              aria-label={t("settings.memory.slider")}
              aria-valuetext={formatGigabytes(memValue)}
              className="accent-clay focus-visible:ring-ring h-6 min-w-0 flex-1 cursor-default outline-hidden focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span
              aria-hidden
              className="text-graphite w-11 shrink-0 text-right text-[0.8125rem] font-medium whitespace-nowrap tabular-nums"
            >
              {formatGigabytes(memValue)}
            </span>
            <button
              type="button"
              disabled={anyBusy}
              aria-pressed={isAutoMemory}
              onClick={resetMemoryToAuto}
              className={cn(
                "dock-item focus-visible:ring-ring focus-visible:ring-offset-card min-h-7 shrink-0 cursor-default rounded-lg border px-2 py-0.5 text-[0.75rem] font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50",
                isAutoMemory
                  ? "border-clay/35 bg-clay/[0.12] text-clay-deep dark:border-clay-soft/40 dark:bg-clay-soft/15 dark:text-cream forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]"
                  : "border-sand-border bg-sand/70 text-ink-muted hover:bg-sand hover:text-graphite",
              )}
            >
              {t("settings.memory.autoShort")}
            </button>
          </div>
        </div>

        <SettingSwitch
          labelId="minimize-on-launch-label"
          label={t("settings.minimizeOnLaunch")}
          checked={minimizeOnLaunch}
          disabled={anyBusy && supportBusy !== "launch"}
          saving={supportBusy === "launch"}
          onClick={toggleMinimizeOnLaunch}
        />
      </div>

      {/* Active update status / progress (only visible when an update action is active) */}
      {(updateState.kind === "available" ||
        updateState.kind === "working" ||
        updateState.kind === "ready" ||
        updateState.kind === "applying") && (
        <div className="border-graphite/10 mt-3.5 flex flex-col gap-2 border-t pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              role="status"
              aria-live="polite"
              className="text-graphite text-[0.8125rem] font-medium"
            >
              {updateState.kind === "available"
                ? t("settings.updateAvailable", { version: updateState.latestVersion })
                : updateState.kind === "working"
                  ? updateState.stage === "downloading"
                    ? downloadPercent !== null
                      ? t("settings.updatingDownloading", { percent: downloadPercent })
                      : t("settings.updatingDownloadingUnknown")
                    : updateState.stage === "verifying"
                      ? t("settings.updatingVerifying")
                      : t("settings.updatingExtracting")
                  : updateState.kind === "ready"
                    ? t("settings.updateReady")
                    : t("settings.updatingRestarting")}
            </span>

            <div className="flex items-center gap-1.5">
              {updateState.kind === "available" && (
                <>
                  {updateState.canInstall && support.installUpdate && (
                    <button
                      ref={installUpdateRef}
                      type="button"
                      onClick={installUpdate}
                      className={BUTTON_SMALL_PRIMARY}
                    >
                      {t("settings.installUpdate")}
                    </button>
                  )}
                  {support.openReleasePage && (
                    <button
                      ref={openReleaseRef}
                      type="button"
                      onClick={() => openRelease(updateState.latestVersion)}
                      className={
                        updateState.canInstall && support.installUpdate
                          ? BUTTON_SMALL_QUIET
                          : BUTTON_SMALL_SOFT
                      }
                    >
                      {t("settings.openRelease")}
                    </button>
                  )}
                </>
              )}
              {updateState.kind === "working" && support.cancelUpdate && (
                <button
                  ref={cancelUpdateRef}
                  type="button"
                  disabled={cancellingUpdate || updateState.stage === "extracting"}
                  onClick={cancelUpdate}
                  className={BUTTON_SMALL_QUIET}
                >
                  {t("settings.cancelUpdate")}
                </button>
              )}
              {updateState.kind === "ready" && support.applyStagedUpdate && (
                <button
                  ref={restartUpdateRef}
                  type="button"
                  onClick={restartToUpdate}
                  className={BUTTON_SMALL_PRIMARY}
                >
                  {t("settings.restartToUpdate")}
                </button>
              )}
            </div>
          </div>

          {updateState.kind === "working" && updateState.stage === "downloading" && (
            <div
              role="progressbar"
              aria-label={t("settings.updateProgress")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={downloadPercent ?? undefined}
              className="bg-sand border-sand-border/60 h-1.5 w-full overflow-hidden rounded-full border"
            >
              {downloadPercent !== null ? (
                <div
                  className="bg-progress-fill h-full rounded-full transition-[width] duration-150"
                  style={{ width: `${downloadPercent}%` }}
                />
              ) : (
                <div className="indeterminate-bar bg-progress-fill h-full w-1/3 rounded-full" />
              )}
            </div>
          )}
        </div>
      )}

      {diagnosticsName && !confirmAction && (
        <div
          role="status"
          aria-live="polite"
          className="border-graphite/10 mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
        >
          <span className="text-graphite min-w-0 flex-1 truncate text-[0.8125rem]">
            {t("settings.diagnosticsExported", { name: diagnosticsName })}
          </span>
          <button type="button" onClick={openLogsFolder} className={BUTTON_SMALL_QUIET}>
            {t("settings.openLogs")}
          </button>
        </div>
      )}

      {confirmAction && (
        <div className="border-graphite/10 mt-3 flex flex-col gap-2 border-t pt-2.5">
          <p className="text-graphite text-[0.8125rem] leading-snug">
            {confirmAction === "retired"
              ? t("settings.clearRetiredVaultsConfirm", { count: retiredCount })
              : t("settings.resetConfirm")}
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={supportBusy !== null}
              className={BUTTON_SMALL_QUIET}
              onClick={() => {
                playSound("click");
                setConfirmAction(null);
                moreActionsRef.current?.focus();
              }}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={supportBusy !== null}
              className={cn(BUTTON_SMALL_DANGER, "px-2.5")}
              onClick={
                confirmAction === "retired" ? confirmDeleteRetiredVaults : confirmResetSettings
              }
            >
              {confirmAction === "retired"
                ? supportBusy === "retired"
                  ? t("settings.clearingRetiredVaults")
                  : t("settings.clearRetiredVaultsDo")
                : t("settings.resetDo")}
            </button>
          </div>
        </div>
      )}

      {(error || updateErrorText) && (
        <p role="alert" className="text-clay-deep mt-2.5 text-[0.8125rem] leading-snug">
          {error ?? updateErrorText}
        </p>
      )}

      <div className="border-graphite/10 mt-4 flex items-center justify-between gap-2 border-t pt-3">
        <div className="-ml-2.5 flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            disabled={anyBusy}
            aria-label={t("settings.openFolder")}
            onClick={openCladeFolder}
            className={cn(BUTTON_SMALL_QUIET, "px-2.5")}
          >
            {t("settings.folderShort")}
          </button>
          {support.checkForUpdates &&
            updateState.kind !== "available" &&
            updateState.kind !== "working" &&
            updateState.kind !== "ready" &&
            updateState.kind !== "applying" && (
              <button
                ref={checkUpdatesRef}
                type="button"
                disabled={updateState.kind === "checking" || anyBusy}
                onClick={checkUpdates}
                className={cn(BUTTON_SMALL_QUIET, "px-2.5 tabular-nums")}
              >
                <span aria-live={updateState.kind === "up_to_date" ? "polite" : undefined}>
                  {updateState.kind === "checking"
                    ? t("settings.checkingUpdates")
                    : updateState.kind === "up_to_date"
                      ? t("settings.updatesUpToDate")
                      : idleUpdateLabel}
                </span>
              </button>
            )}
          <DropdownMenu>
            <DropdownMenuTrigger
              ref={moreActionsRef}
              disabled={anyBusy}
              aria-label={t("settings.moreActions")}
              onClick={() => playSound("click")}
              className={cn(
                BUTTON_SMALL_QUIET,
                "data-popup-open:text-graphite size-9 shrink-0 p-0 data-popup-open:bg-[var(--quiet-hover)]",
              )}
            >
              <MoreHorizontal aria-hidden strokeWidth={1.75} className="size-4 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="bottom"
              align="start"
              sideOffset={8}
              className="flex w-max max-w-[min(20rem,calc(100vw-2rem))] min-w-[13.5rem] flex-col gap-0.5 rounded-xl p-1.5 shadow-xl duration-150"
            >
              <DropdownMenuItem
                disabled={anyBusy}
                className="text-popover-foreground/90 focus:bg-accent focus:text-accent-foreground min-h-9 rounded-lg px-3 py-1.5 text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-150"
                onClick={exportDiagnostics}
              >
                {supportBusy === "diagnostics"
                  ? t("settings.exporting")
                  : t("settings.exportDiagnostics")}
              </DropdownMenuItem>
              {retiredCount > 0 && support.clearRetiredVaults && (
                <DropdownMenuItem
                  disabled={anyBusy}
                  className="text-popover-foreground/90 focus:bg-accent focus:text-accent-foreground min-h-9 rounded-lg px-3 py-1.5 text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-150"
                  onClick={() => {
                    playSound("click");
                    setDiagnosticsName(null);
                    setError(null);
                    setConfirmAction("retired");
                  }}
                >
                  {t("settings.clearRetiredVaults", { count: retiredCount })}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator className="bg-popover-foreground/12 mx-1 my-1" />
              <DropdownMenuItem
                disabled={anyBusy}
                className="text-popover-foreground/85 focus:bg-accent focus:text-accent-foreground min-h-9 rounded-lg px-3 py-1.5 text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-150"
                onClick={() => {
                  playSound("click");
                  setDiagnosticsName(null);
                  setError(null);
                  setConfirmAction("reset");
                }}
              >
                {t("settings.resetSettings")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <CatEgg />
          <button
            ref={doneRef}
            type="button"
            disabled={anyBusy}
            className={cn(
              BUTTON_SOFT,
              "min-h-10 shrink-0 rounded-[1rem] px-4 py-1.5 text-[0.875rem]",
            )}
            onClick={() => {
              playSound("click");
              close(false);
            }}
          >
            {t("common.done")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
