import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  type SubmitEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  MAX_SKIN_BYTES,
  type AccountsApi,
  type AccountsSnapshot,
  type Appearance,
  type SkinModel,
} from "@/lib/accounts/api";
import { useT } from "@/lib/i18n";
import { describeError, errorCode } from "@/lib/i18n/errors";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { CapeStage } from "./CapePreviewCard";
import { VaultRecovery } from "./VaultRecovery";
import { Segmented } from "./Segmented";
import {
  BUTTON_PRIMARY,
  BUTTON_SMALL_PRIMARY,
  BUTTON_SMALL_QUIET,
  BUTTON_SMALL_SOFT,
  FIELD,
  LABEL,
} from "./modalStyles";

type Load =
  { kind: "loading" } | { kind: "ready"; look: Appearance } | { kind: "failed"; error: unknown };

type Busy = "upload" | "model" | "cape" | null;

type PendingCapeFocus = { kind: "equip" } | { kind: "hide" } | null;

const SKIN_MODELS = ["classic", "slim"] as const;

interface Props {
  account: { id: string; needsSignIn: boolean };
  skin: boolean;
  cape: boolean;
  api: AccountsApi;
  /** Disables appearance controls when the parent dialog is locked (such as account removal). */
  disabled?: boolean;
  /** "Start fresh?" (forgotten passphrase) is showing: held by the dialog so Escape leaves it alone. */
  setRecovering: (recovering: boolean) => void;
  onVaultReset?: (snapshot: AccountsSnapshot) => void;
  /** Called when an inline vault unlock removes the unlock form so the dialog can keep focus. */
  onUnlockFocus?: () => void;
}

/**
 * Minimalist appearance rows inside AccountDialog: one clean skin row (model pills + Upload skin)
 * and an open, box-free 3D cape carousel (`‹ [Cape] ›`).
 */
export function AccountAppearance({
  account,
  skin,
  cape,
  api,
  disabled = false,
  setRecovering,
  onVaultReset,
  onUnlockFocus,
}: Props) {
  const t = useT();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [model, setModel] = useState<SkinModel>("classic");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<unknown>(null);
  const [capeIndex, setCapeIndex] = useState(0);
  const needsSignIn = account.needsSignIn;
  const [prevAccountId, setPrevAccountId] = useState(account.id);
  const [prevApi, setPrevApi] = useState(api);
  const [prevNeedsSignIn, setPrevNeedsSignIn] = useState(needsSignIn);
  if (prevAccountId !== account.id || prevApi !== api || prevNeedsSignIn !== needsSignIn) {
    setPrevAccountId(account.id);
    setPrevApi(api);
    setPrevNeedsSignIn(needsSignIn);
    if (prevAccountId !== account.id || prevApi !== api || needsSignIn) {
      setLoad({ kind: "loading" });
      setModel("classic");
      setBusy(null);
      setError(null);
      setCapeIndex(0);
    }
  }

  const inFlight = useRef(false);
  const read = useRef(false);
  const placed = useRef(false);
  const capeEmptyRef = useRef<HTMLParagraphElement>(null);
  const capeCarouselRef = useRef<HTMLDivElement>(null);
  const hideCapeRef = useRef<HTMLButtonElement>(null);
  const equipCapeRef = useRef<HTMLButtonElement>(null);
  const prevCapeRef = useRef<HTMLButtonElement>(null);
  const nextCapeRef = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const requestSeq = useRef(0);
  const needsSignInRef = useRef(needsSignIn);
  const sourceKeyRef = useRef<{
    id: string;
    api: AccountsApi;
    needsSignIn: boolean;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const skinGroupRef = useRef<HTMLDivElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const restoreUploadFocus = useRef(false);
  const restoreModelFocus = useRef(false);
  const pendingCapeFocus = useRef<PendingCapeFocus>(null);
  const pendingRetryFocus = useRef(false);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const lastFailedAction = useRef<(() => void) | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    needsSignInRef.current = needsSignIn;
    const prev = sourceKeyRef.current;
    if (
      prev !== null &&
      (prev.id !== account.id || prev.api !== api || (needsSignIn && !prev.needsSignIn))
    ) {
      requestSeq.current += 1;
      inFlight.current = false;
      read.current = false;
      placed.current = false;
      restoreModelFocus.current = false;
      pendingCapeFocus.current = null;
      pendingRetryFocus.current = false;
      lastFailedAction.current = null;
    }
    sourceKeyRef.current = { id: account.id, api, needsSignIn };
  }, [account.id, api, needsSignIn]);

  useEffect(() => {
    if (!restoreUploadFocus.current || busy !== null) return;
    if (disabled) {
      restoreUploadFocus.current = false;
      return;
    }
    restoreUploadFocus.current = false;
    uploadButtonRef.current?.focus();
  }, [busy, disabled]);

  useEffect(() => {
    if (!restoreModelFocus.current || busy !== null) return;
    if (disabled) {
      restoreModelFocus.current = false;
      return;
    }
    restoreModelFocus.current = false;
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) return;
    skinGroupRef.current
      ?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
      ?.focus();
  }, [busy, disabled, model]);

  useEffect(() => {
    const pending = pendingCapeFocus.current;
    if (!pending) return;
    if (disabled) {
      pendingCapeFocus.current = null;
      return;
    }
    if (busy !== null || load.kind !== "ready") return;
    pendingCapeFocus.current = null;
    const fallback =
      nextCapeRef.current ??
      prevCapeRef.current ??
      capeCarouselRef.current ??
      capeEmptyRef.current ??
      uploadButtonRef.current;
    const sameBtn =
      equipCapeRef.current && !equipCapeRef.current.disabled ? equipCapeRef.current : null;
    const hideBtn =
      hideCapeRef.current && !hideCapeRef.current.disabled ? hideCapeRef.current : null;
    const target =
      pending.kind === "equip"
        ? (hideBtn ?? sameBtn ?? fallback)
        : (sameBtn ?? hideBtn ?? fallback);
    target?.focus();
  }, [busy, disabled, load]);

  useEffect(() => {
    if (!pendingRetryFocus.current || load.kind === "loading") return;
    pendingRetryFocus.current = false;
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) return;
    if (load.kind === "ready") {
      (uploadButtonRef.current ?? equipCapeRef.current ?? capeEmptyRef.current)?.focus();
    } else if (load.kind === "failed") {
      retryButtonRef.current?.focus();
    }
  }, [load.kind]);

  const show = useCallback((look: Appearance) => {
    setError(null);
    setLoad({ kind: "ready", look });
    if (look.skinModel) setModel(look.skinModel);
    if (!placed.current && look.capes.length > 0) {
      placed.current = true;
      const activeIdx = look.capes.findIndex((c) => c.active);
      setCapeIndex(activeIdx >= 0 ? activeIdx : 0);
    } else {
      setCapeIndex((prev) => Math.min(prev, Math.max(0, look.capes.length - 1)));
    }
  }, []);

  const reload = useCallback(() => {
    if (!alive.current || (!skin && !cape) || needsSignIn || needsSignInRef.current) return;
    const seq = ++requestSeq.current;
    lastFailedAction.current = null;
    setError(null);
    setLoad({ kind: "loading" });
    api.appearance(account.id).then(
      (look) => {
        if (!alive.current || seq !== requestSeq.current || needsSignInRef.current) return;
        show(look);
      },
      (e: unknown) => {
        if (!alive.current || seq !== requestSeq.current || needsSignInRef.current) return;
        setLoad({ kind: "failed", error: e });
      },
    );
  }, [api, account.id, skin, cape, needsSignIn, show]);

  useEffect(() => {
    if ((!skin && !cape) || needsSignIn || read.current) return;
    read.current = true;
    reload();
  }, [skin, cape, needsSignIn, reload]);

  const change = (
    kind: Exclude<Busy, null>,
    run: () => Promise<Appearance>,
    capeFocus?: PendingCapeFocus,
    options?: { playClick?: boolean; onError?: () => void; retry?: () => void },
  ) => {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    const seq = ++requestSeq.current;
    pendingCapeFocus.current = capeFocus ?? null;
    lastFailedAction.current = null;
    setBusy(kind);
    setError(null);
    if (options?.playClick !== false) playSound("click");
    run().then(
      (look) => {
        if (!alive.current || seq !== requestSeq.current || needsSignInRef.current) return;
        inFlight.current = false;
        setBusy(null);
        if (kind === "upload") restoreUploadFocus.current = true;
        if (kind === "model") restoreModelFocus.current = true;
        show(look);
      },
      (e: unknown) => {
        if (!alive.current || seq !== requestSeq.current || needsSignInRef.current) return;
        inFlight.current = false;
        setBusy(null);
        if (kind === "upload") restoreUploadFocus.current = true;
        if (kind === "model") restoreModelFocus.current = true;
        options?.onError?.();
        lastFailedAction.current = options?.retry ?? (() => change(kind, run, capeFocus, options));
        setError(e);
      },
    );
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || disabled || inFlight.current) return;
    if (file.size > MAX_SKIN_BYTES) {
      lastFailedAction.current = null;
      setError({ code: "skin_too_large" });
      return;
    }
    const targetAccount = account.id;
    const targetModel = model;
    let cachedBytes: Uint8Array | null = null;
    change("upload", async () => {
      cachedBytes ??= new Uint8Array(await file.arrayBuffer());
      return api.setSkin(targetAccount, targetModel, cachedBytes);
    });
  };

  const ready = load.kind === "ready";
  const look = ready ? load.look : null;
  const idle = !disabled && ready && busy === null;
  const totalCapes = look?.capes.length ?? 0;
  const safeIndex = totalCapes > 0 ? Math.min(capeIndex, totalCapes - 1) : 0;
  const currentCape = look && totalCapes > 0 ? look.capes[safeIndex] : null;
  const currentCapeName = currentCape
    ? (currentCape.alias ?? t("appearance.capeUnnamed", { n: safeIndex + 1 }))
    : "";
  const multiCapes = totalCapes > 1;

  const stepCape = (delta: number) => {
    if (!multiCapes || !idle) return;
    playSound("select");
    setCapeIndex((i) => (i + delta + totalCapes) % totalCapes);
  };

  const onCarouselKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!multiCapes || !idle) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepCape(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepCape(1);
    }
  };

  const notice =
    (skin || cape) && (needsSignIn || load.kind === "failed" || error) ? (
      <Notice
        needsSignIn={needsSignIn}
        failure={load.kind === "failed" ? load.error : error}
        locked={!needsSignIn && load.kind === "failed" && errorCode(load.error) === "vault_locked"}
        disabled={disabled}
        api={api}
        retryButtonRef={retryButtonRef}
        onRetry={() => {
          pendingRetryFocus.current = true;
          if (load.kind === "failed") {
            reload();
          } else if (lastFailedAction.current) {
            lastFailedAction.current();
          } else {
            reload();
          }
        }}
        onUnlocked={() => {
          onUnlockFocus?.();
          if (load.kind !== "failed" && lastFailedAction.current) {
            lastFailedAction.current();
          } else {
            reload();
          }
        }}
        onAsking={setRecovering}
        onVaultReset={onVaultReset}
      />
    ) : null;

  return (
    <div className="flex flex-col">
      {skin && !needsSignIn && (
        <div
          ref={skinGroupRef}
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 pb-3.5",
            cape && "border-graphite/[0.08] border-b",
          )}
        >
          <Segmented
            compact
            value={model}
            onChange={(next) => {
              if (next === model || !idle) return;
              playSound("select");
              setModel(next);
              if (look?.hasCustomSkin && api.setSkinModel && next !== look.skinModel) {
                const runModelChange = () => {
                  setModel(next);
                  change("model", () => api.setSkinModel!(account.id, next), undefined, {
                    playClick: false,
                    onError: () => {
                      if (look.skinModel) setModel(look.skinModel);
                    },
                    retry: runModelChange,
                  });
                };
                runModelChange();
              }
            }}
            label={t("accountModal.skinModel")}
            disabled={!idle}
            options={SKIN_MODELS.map((m) => ({
              value: m,
              label: t(
                m === "classic" ? "accountModal.skinClassicShort" : "accountModal.skinSlimShort",
              ),
              disabled: !idle,
            }))}
          />
          <input
            ref={fileInput}
            type="file"
            accept="image/png"
            hidden
            tabIndex={-1}
            aria-hidden="true"
            onChange={onFile}
          />
          <button
            ref={uploadButtonRef}
            type="button"
            disabled={!idle}
            className={BUTTON_SMALL_SOFT}
            onClick={() => {
              if (idle) {
                playSound("click");
                fileInput.current?.click();
              }
            }}
          >
            {busy === "upload" ? t("accountModal.uploading") : t("accountModal.uploadSkin")}
          </button>
        </div>
      )}

      {cape && !needsSignIn && (
        <>
          {look === null ? (
            load.kind === "loading" && (
              <div className="flex min-h-[7rem] items-center justify-center py-3">
                <p className="text-ink-muted text-[0.875rem]">{t("appearance.loading")}</p>
              </div>
            )
          ) : !currentCape ? (
            <div className="py-3">
              <p
                ref={capeEmptyRef}
                tabIndex={-1}
                className="text-ink-muted text-[0.8125rem] outline-hidden"
              >
                {t("appearance.noCapes")}
              </p>
            </div>
          ) : (
            <div
              ref={capeCarouselRef}
              tabIndex={-1}
              data-cape-carousel=""
              onKeyDown={onCarouselKeyDown}
              className="flex items-center justify-between gap-2 py-2.5 outline-hidden"
            >
              {multiCapes ? (
                <button
                  ref={prevCapeRef}
                  type="button"
                  disabled={!idle}
                  aria-label={t("appearance.prevCape")}
                  onClick={() => stepCape(-1)}
                  className={cn(
                    BUTTON_SMALL_QUIET,
                    "grid size-8 shrink-0 place-items-center rounded-xl p-0",
                  )}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
              ) : (
                <span className="size-8 shrink-0" aria-hidden="true" />
              )}

              <div className="flex min-w-0 items-center gap-3.5">
                <CapeStage key={currentCape.id} cape={currentCape} name={currentCapeName} />
                <div className="flex min-w-[7.25rem] flex-col items-start gap-2">
                  <p
                    className="text-graphite max-w-[8.5rem] truncate font-serif text-[1.125rem] leading-tight font-normal tracking-[-0.015em]"
                    title={currentCapeName}
                  >
                    {currentCapeName}
                  </p>
                  {currentCape.active ? (
                    <button
                      ref={hideCapeRef}
                      type="button"
                      data-equipped-badge=""
                      disabled={!idle}
                      onClick={() =>
                        change("cape", () => api.setCape(account.id, null), { kind: "hide" })
                      }
                      className={cn(
                        BUTTON_SMALL_QUIET,
                        "-ml-2.5 min-h-8 rounded-lg px-2.5 py-1 text-[0.8125rem]",
                      )}
                    >
                      {t("appearance.equippedRemove")}
                    </button>
                  ) : (
                    <button
                      ref={equipCapeRef}
                      type="button"
                      disabled={!idle}
                      aria-label={t("appearance.equipNamed", { name: currentCapeName })}
                      className={BUTTON_SMALL_PRIMARY}
                      onClick={() =>
                        change("cape", () => api.setCape(account.id, currentCape.id), {
                          kind: "equip",
                        })
                      }
                    >
                      {t("appearance.equip")}
                    </button>
                  )}
                </div>
              </div>

              {multiCapes ? (
                <button
                  ref={nextCapeRef}
                  type="button"
                  disabled={!idle}
                  aria-label={t("appearance.nextCape")}
                  onClick={() => stepCape(1)}
                  className={cn(
                    BUTTON_SMALL_QUIET,
                    "grid size-8 shrink-0 place-items-center rounded-xl p-0",
                  )}
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              ) : (
                <span className="size-8 shrink-0" aria-hidden="true" />
              )}
            </div>
          )}
        </>
      )}

      {notice}
    </div>
  );
}

function Notice({
  needsSignIn,
  failure,
  locked,
  disabled,
  api,
  retryButtonRef,
  onRetry,
  onUnlocked,
  onAsking,
  onVaultReset,
}: {
  needsSignIn: boolean;
  failure: unknown;
  locked: boolean;
  disabled: boolean;
  api: AccountsApi;
  retryButtonRef: RefObject<HTMLButtonElement | null>;
  onRetry: () => void;
  onUnlocked: () => void;
  onAsking: (asking: boolean) => void;
  onVaultReset?: (snapshot: AccountsSnapshot) => void;
}) {
  const t = useT();
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [refocusSeq, setRefocusSeq] = useState(0);
  const [prevApi, setPrevApi] = useState(api);
  const [prevNeedsSignIn, setPrevNeedsSignIn] = useState(needsSignIn);
  if (prevApi !== api || prevNeedsSignIn !== needsSignIn) {
    setPrevApi(api);
    setPrevNeedsSignIn(needsSignIn);
    setBusy(false);
    setUnlockError(null);
    if (needsSignIn) setPass("");
  }
  const alive = useRef(true);
  const unlockSeq = useRef(0);
  const passInputRef = useRef<HTMLInputElement>(null);
  const pendingPassFocus = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      unlockSeq.current += 1;
    };
  }, []);

  useEffect(() => {
    unlockSeq.current += 1;
    pendingPassFocus.current = false;
  }, [api, needsSignIn, locked]);

  useEffect(() => {
    if (!pendingPassFocus.current || disabled || busy) return;
    pendingPassFocus.current = false;
    passInputRef.current?.focus();
  }, [disabled, busy, refocusSeq]);

  if (needsSignIn) {
    return (
      <p role="alert" className="text-clay-deep py-1 text-[0.875rem]">
        {t("appearance.needsSignIn")}
      </p>
    );
  }

  const unlock = (e: SubmitEvent) => {
    e.preventDefault();
    if (disabled || busy || pass.length === 0) return;
    const seq = ++unlockSeq.current;
    pendingPassFocus.current = false;
    setBusy(true);
    setUnlockError(null);
    api.unlockVault(pass).then(
      () => {
        if (!alive.current || seq !== unlockSeq.current) return;
        pendingPassFocus.current = false;
        setPass("");
        setBusy(false);
        onUnlocked();
      },
      (err: unknown) => {
        if (!alive.current || seq !== unlockSeq.current) return;
        setPass("");
        setBusy(false);
        setUnlockError(describeError("vault", err));
        pendingPassFocus.current = true;
        setRefocusSeq((n) => n + 1);
      },
    );
  };

  return (
    <div className="mt-1 flex flex-col gap-2">
      <p role="alert" className="text-clay-deep text-[0.8125rem]">
        {describeError("appearance", failure)}
      </p>
      {locked ? (
        <VaultRecovery
          api={api}
          layout="inline"
          disabled={disabled || busy}
          onAsking={onAsking}
          onReset={(snap) => {
            pendingPassFocus.current = false;
            setPass("");
            setUnlockError(null);
            onVaultReset?.(snap);
          }}
        >
          {(recoveryLink) => (
            <>
              <form onSubmit={unlock} className="flex flex-wrap items-end gap-2.5" noValidate>
                <div className="flex min-w-[11rem] flex-1 flex-col gap-1">
                  <label htmlFor="appearance-unlock" className={LABEL}>
                    {t("common.passphrase")}
                  </label>
                  <input
                    ref={passInputRef}
                    id="appearance-unlock"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={disabled || busy}
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    aria-invalid={unlockError ? true : undefined}
                    aria-describedby={unlockError ? "appearance-unlock-error" : undefined}
                    className={cn(FIELD, "h-10")}
                  />
                </div>
                <button
                  type="submit"
                  disabled={disabled || busy || pass.length === 0}
                  className={cn(
                    BUTTON_PRIMARY,
                    "min-h-10 rounded-[1rem] px-4 py-1.5 text-[0.875rem]",
                  )}
                >
                  {busy ? t("common.working") : t("common.unlock")}
                </button>
                {unlockError && (
                  <p
                    id="appearance-unlock-error"
                    role="alert"
                    className="text-clay-deep w-full text-[0.8125rem]"
                  >
                    {unlockError}
                  </p>
                )}
              </form>
              {recoveryLink}
            </>
          )}
        </VaultRecovery>
      ) : (
        errorCode(failure) !== "invalid_skin" &&
        errorCode(failure) !== "skin_too_large" && (
          <div>
            <button
              ref={retryButtonRef}
              type="button"
              disabled={disabled}
              className={BUTTON_SMALL_QUIET}
              onClick={() => {
                if (!disabled) {
                  playSound("click");
                  onRetry();
                }
              }}
            >
              {t("common.tryAgain")}
            </button>
          </div>
        )
      )}
    </div>
  );
}
