import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
  type RefObject,
} from "react";
import type {
  AccountsApi,
  AccountsSnapshot,
  DeviceSignInPrompt,
  SignInStage,
} from "@/lib/accounts/api";
import { useT, type MessageKey } from "@/lib/i18n";
import { describeError, errorCode } from "@/lib/i18n/errors";
import { encodeQr, qrSvgPath } from "@/lib/qr/qr";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { Modal, ModalFooter, ModalHeader } from "./Modal";
import {
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  BUTTON_SMALL_QUIET,
  BUTTON_SOFT,
  FIELD,
  FIELD_COMPACT,
  LABEL,
} from "./modalStyles";
import { VaultRecovery } from "./VaultRecovery";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set to sign an existing account in again (it must be the same Minecraft account). */
  account: { id: string; username: string } | null;
  onSignedIn: (snapshot: AccountsSnapshot) => void;
  onVaultReset?: (snapshot: AccountsSnapshot) => void;
  api: AccountsApi;
}

type SignInMethod = "browser" | "phone";

type Phase =
  | { kind: "checking" }
  | { kind: "create" }
  | { kind: "unlock" }
  | { kind: "choose" }
  | { kind: "working"; stage: SignInStage }
  | { kind: "error"; code: string | null; message: string; recheckVault?: boolean };

const STAGE_TEXT: Record<SignInStage, MessageKey> = {
  opening: "signin.stage.opening",
  waiting: "signin.stage.waiting",
  finishing: "signin.stage.finishing",
};

const MIN_PASSPHRASE = 8;

function shortVerificationUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./i, "");
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
    return `${host}${path}`;
  } catch {
    return raw;
  }
}

function normalizeDeviceCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Minimalist Microsoft sign-in dialog: vault unlock/create if needed, then two clean buttons
 * ("Sign in with browser" / "Via QR code on phone"), and a centered QR + code chip for phone sign-in.
 */
export function SignInDialog({
  open,
  onOpenChange,
  account,
  onSignedIn,
  onVaultReset,
  api,
}: Props) {
  const cancelRef = useRef<((closeOnCancel?: boolean) => Promise<void> | void) | null>(null);
  const dismissedRef = useRef(!open);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const [session, setSession] = useState(0);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSession((n) => n + 1);
      setAsking(false);
      setBusy(false);
    }
  }

  useEffect(() => {
    const cancel = () => {
      dismissedRef.current = true;
      const fn = cancelRef.current;
      cancelRef.current = null;
      void fn?.(false);
    };
    if (open) {
      dismissedRef.current = false;
      return cancel;
    }
    cancel();
    return undefined;
  }, [open]);

  const dismiss = () => {
    dismissedRef.current = true;
    void cancelRef.current?.(false);
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) dismiss();
        else onOpenChange(true);
      }}
      size="sm"
      className="!px-6 !py-5 sm:max-w-[23.5rem]"
      closeOnBackdrop={false}
      locked={asking || busy}
    >
      <Flow
        key={session}
        account={account}
        api={api}
        busy={busy}
        setBusy={setBusy}
        cancelRef={cancelRef}
        dismissedRef={dismissedRef}
        onAsking={setAsking}
        onClose={dismiss}
        onSignedIn={onSignedIn}
        onVaultReset={onVaultReset}
      />
    </Modal>
  );
}

function Flow({
  account,
  api,
  busy,
  setBusy,
  cancelRef,
  dismissedRef,
  onAsking,
  onClose,
  onSignedIn,
  onVaultReset,
}: Pick<Props, "account" | "api" | "onSignedIn" | "onVaultReset"> & {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  cancelRef: RefObject<((closeOnCancel?: boolean) => Promise<void> | void) | null>;
  dismissedRef: RefObject<boolean>;
  onAsking: (asking: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [method, setMethod] = useState<SignInMethod>("browser");
  const [devicePrompt, setDevicePrompt] = useState<DeviceSignInPrompt | null>(null);
  const [copied, setCopied] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [prevKind, setPrevKind] = useState(phase.kind);
  if (phase.kind !== prevKind) {
    setPrevKind(phase.kind);
    if (phase.kind !== "working") setCancelling(false);
  }

  const mountedRef = useRef(true);
  const stopProgressRef = useRef<(() => void) | null>(null);
  const stopDeviceCodeRef = useRef<(() => void) | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const attemptSeqRef = useRef(0);
  const vaultOpSeqRef = useRef(0);
  const errorPrimaryRef = useRef<HTMLButtonElement>(null);
  const passInputRef = useRef<HTMLInputElement>(null);
  const methodRefs = useRef(new Map<SignInMethod, HTMLButtonElement>());
  const pendingVaultFocusRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    const attemptSeq = attemptSeqRef;
    const vaultOpSeq = vaultOpSeqRef;
    return () => {
      mountedRef.current = false;
      attemptSeq.current += 1;
      vaultOpSeq.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      void cancelRef.current?.(false);
      stopProgressRef.current?.();
      stopProgressRef.current = null;
      stopDeviceCodeRef.current?.();
      stopDeviceCodeRef.current = null;
    };
  }, [cancelRef]);

  const errorApproval = phase.kind === "error" && phase.code === "approval_required";
  useEffect(() => {
    if (phase.kind === "error" && !dismissedRef.current) {
      errorPrimaryRef.current?.focus();
    }
  }, [phase.kind, errorApproval, dismissedRef]);

  useEffect(() => {
    if (phase.kind === "choose" && !dismissedRef.current) {
      (methodRefs.current.get(method) ?? methodRefs.current.get("browser"))?.focus();
    }
  }, [phase.kind, method, dismissedRef]);

  useEffect(() => {
    if (!busy && fieldError && pendingVaultFocusRef.current) {
      pendingVaultFocusRef.current = false;
      passInputRef.current?.focus();
    }
  }, [busy, fieldError]);

  const start = async (chosenMethod: SignInMethod = method) => {
    if (!mountedRef.current || dismissedRef.current) return;
    const prevCancel = cancelRef.current;
    cancelRef.current = null;
    const attempt = ++attemptSeqRef.current;
    const isStale = () =>
      !mountedRef.current || dismissedRef.current || attempt !== attemptSeqRef.current;

    let cancelled = false;
    let shouldCloseOnCancel = true;
    let finished = false;
    let signInStarted = false;
    let stopProgress: (() => void) | null = null;
    let stopDeviceCode: (() => void) | null = null;

    setMethod(chosenMethod);
    setDevicePrompt(null);
    setCopied(false);
    setCancelling(false);
    setPhase({ kind: "working", stage: "opening" });

    stopProgressRef.current?.();
    stopProgressRef.current = null;
    stopDeviceCodeRef.current?.();
    stopDeviceCodeRef.current = null;

    const clearListeners = () => {
      const unsubProg = stopProgress;
      stopProgress = null;
      if (unsubProg) {
        if (stopProgressRef.current === unsubProg) stopProgressRef.current = null;
        unsubProg();
      }
      const unsubDev = stopDeviceCode;
      stopDeviceCode = null;
      if (unsubDev) {
        if (stopDeviceCodeRef.current === unsubDev) stopDeviceCodeRef.current = null;
        unsubDev();
      }
    };

    const myCancel = async (closeOnCancel = true) => {
      cancelled = true;
      shouldCloseOnCancel = closeOnCancel;
      finished = true;
      clearListeners();
      if (cancelRef.current === myCancel) cancelRef.current = null;
      if (signInStarted) {
        await api.cancelSignIn().catch(() => undefined);
      }
    };
    cancelRef.current = myCancel;

    if (prevCancel) {
      await prevCancel(false);
      if (cancelled || isStale()) {
        if (cancelled && shouldCloseOnCancel && !isStale()) onClose();
        return;
      }
    }

    try {
      const unsubscribeProgress = await api.onSignInProgress((stage) => {
        if (finished || cancelled || isStale()) return;
        setPhase((p) => (p.kind === "working" ? { kind: "working", stage } : p));
      });
      if (cancelled || finished || isStale()) {
        unsubscribeProgress();
        if (cancelled && shouldCloseOnCancel && !isStale()) onClose();
        return;
      }
      stopProgress = unsubscribeProgress;
      stopProgressRef.current = unsubscribeProgress;

      if (chosenMethod === "phone" && typeof api.onDeviceSignInCode === "function") {
        const unsubscribeCode = await api.onDeviceSignInCode((prompt) => {
          if (finished || cancelled || isStale()) return;
          setDevicePrompt(prompt);
        });
        if (cancelled || finished || isStale()) {
          unsubscribeCode();
          clearListeners();
          if (cancelled && shouldCloseOnCancel && !isStale()) onClose();
          return;
        }
        stopDeviceCode = unsubscribeCode;
        stopDeviceCodeRef.current = unsubscribeCode;
      }

      signInStarted = true;
      const snapshot =
        chosenMethod === "phone"
          ? await api.deviceSignIn(account?.id ?? null)
          : await api.signIn(account?.id ?? null);
      if (cancelled || isStale()) {
        if (cancelled && shouldCloseOnCancel && !isStale()) onClose();
        return;
      }
      playSound("primary");
      onSignedIn(snapshot);
    } catch (e: unknown) {
      if (!mountedRef.current || attempt !== attemptSeqRef.current) return;
      const code = errorCode(e);
      if (code === "cancelled" || cancelled) {
        if (shouldCloseOnCancel && !dismissedRef.current) onClose();
        return;
      }
      if (dismissedRef.current) return;
      setPhase({
        kind: "error",
        code,
        message: describeError("signIn", e),
        recheckVault: code === null || code === "vault_locked",
      });
    } finally {
      if (attempt === attemptSeqRef.current) {
        finished = true;
        clearListeners();
        if (cancelRef.current === myCancel) cancelRef.current = null;
      }
    }
  };

  const switchToChoose = () => {
    const finishingNow = phase.kind === "working" && phase.stage === "finishing";
    if (finishingNow || cancelling) return;
    playSound("click");
    attemptSeqRef.current += 1;
    stopProgressRef.current?.();
    stopProgressRef.current = null;
    stopDeviceCodeRef.current?.();
    stopDeviceCodeRef.current = null;
    setDevicePrompt(null);
    setCopied(false);
    setCancelling(false);
    setPhase({ kind: "choose" });
    const prev = cancelRef.current;
    if (prev) {
      const p = Promise.resolve(prev(false)).finally(() => {
        if (cancelRef.current === waitPrev) cancelRef.current = null;
      });
      const waitPrev = () => p;
      cancelRef.current = waitPrev;
    }
  };

  useEffect(() => {
    let stale = false;
    api.vaultStatus().then(
      (s) => {
        if (stale || !mountedRef.current || dismissedRef.current) return;
        if (!s.exists) setPhase({ kind: "create" });
        else if (!s.unlocked) setPhase({ kind: "unlock" });
        else setPhase({ kind: "choose" });
      },
      (e: unknown) => {
        if (stale || !mountedRef.current || dismissedRef.current) return;
        setPhase({
          kind: "error",
          code: errorCode(e),
          message: describeError("signIn", e),
          recheckVault: true,
        });
      },
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per opening or explicit vault retry
  }, [checkAttempt]);

  const submitPassphrase = (e: SubmitEvent) => {
    e.preventDefault();
    if (busy) return;
    const creating = phase.kind === "create";
    if (!creating && phase.kind !== "unlock") return;
    if (creating && (pass.length < MIN_PASSPHRASE || pass !== confirm)) return;
    const seq = ++vaultOpSeqRef.current;
    setBusy(true);
    setFieldError(null);
    (creating ? api.createVault(pass) : api.unlockVault(pass)).then(
      () => {
        if (!mountedRef.current || vaultOpSeqRef.current !== seq) return;
        setPass("");
        setConfirm("");
        setBusy(false);
        if (dismissedRef.current) return;
        setPhase({ kind: "choose" });
      },
      (err: unknown) => {
        if (!mountedRef.current || vaultOpSeqRef.current !== seq) return;
        pendingVaultFocusRef.current = true;
        setBusy(false);
        setPass("");
        setConfirm("");
        setFieldError(describeError("vault", err));
      },
    );
  };

  const copyDeviceCode = () => {
    if (!devicePrompt) return;
    playSound("click");
    const clean = normalizeDeviceCode(devicePrompt.userCode);
    void navigator.clipboard?.writeText(clean).catch(() => undefined);
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      if (mountedRef.current) setCopied(false);
    }, 1800);
  };

  const qrSvg = useMemo(() => {
    if (!devicePrompt) return null;
    try {
      return qrSvgPath(encodeQr(devicePrompt.qrUri), 4);
    } catch {
      try {
        return qrSvgPath(encodeQr(devicePrompt.verificationUri), 4);
      } catch {
        return null;
      }
    }
  }, [devicePrompt]);

  const title = account ? t("signin.againTitle") : t("signin.title");

  if (phase.kind === "create" || phase.kind === "unlock") {
    const creating = phase.kind === "create";
    const mismatch = creating && confirm.length > 0 && confirm !== pass;
    const form = (recoveryLink: ReactNode) => (
      <form onSubmit={submitPassphrase} className="flex flex-col gap-3.5" noValidate>
        <ModalHeader
          title={creating ? t("signin.createTitle") : t("signin.unlockTitle")}
          description={creating ? t("signin.createDescription") : undefined}
          className="mb-0.5"
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="vault-pass" className={LABEL}>
            {t("common.passphrase")}
          </label>
          <input
            ref={passInputRef}
            id="vault-pass"
            autoFocus
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            className={cn(FIELD, "h-10")}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={
              [creating ? "vault-pass-note" : null, fieldError ? "vault-pass-error" : null]
                .filter(Boolean)
                .join(" ") || undefined
            }
          />
          {creating && (
            <span id="vault-pass-note" className="text-ink-muted text-[0.8125rem]">
              {t("signin.passphraseNote", { count: MIN_PASSPHRASE })}
            </span>
          )}
        </div>
        {creating && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="vault-confirm" className={LABEL}>
              {t("signin.repeat")}
            </label>
            <input
              id="vault-confirm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={mismatch || undefined}
              aria-describedby={mismatch ? "vault-confirm-error" : undefined}
              className={cn(FIELD, "h-10")}
            />
            {mismatch && (
              <span id="vault-confirm-error" className="text-clay-deep text-[0.8125rem]">
                {t("signin.mismatch")}
              </span>
            )}
          </div>
        )}
        {fieldError && (
          <p id="vault-pass-error" role="alert" className="text-clay-deep text-[0.875rem]">
            {fieldError}
          </p>
        )}
        {recoveryLink}
        <ModalFooter>
          <button
            type="button"
            disabled={busy}
            className={BUTTON_QUIET}
            onClick={() => {
              playSound("click");
              onClose();
            }}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={
              busy ||
              pass.length === 0 ||
              (creating && (pass.length < MIN_PASSPHRASE || pass !== confirm))
            }
            className={BUTTON_PRIMARY}
          >
            {busy ? t("common.working") : creating ? t("common.continue") : t("common.unlock")}
          </button>
        </ModalFooter>
      </form>
    );
    if (creating) return form(null);
    return (
      <VaultRecovery
        api={api}
        layout="modal"
        disabled={busy}
        onAsking={onAsking}
        onReset={(snap) => {
          vaultOpSeqRef.current += 1;
          setBusy(false);
          setPass("");
          setConfirm("");
          setFieldError(null);
          onVaultReset?.(snap);
          setPhase({ kind: "create" });
        }}
      >
        {form}
      </VaultRecovery>
    );
  }

  if (phase.kind === "error") {
    const approval = phase.code === "approval_required";
    const canChooseOther =
      !approval && !phase.recheckVault && phase.code !== null && phase.code !== "vault_locked";
    return (
      <>
        <ModalHeader title={title} className="mb-3" />
        <p role="alert" className="text-graphite mb-2 text-[0.9375rem]">
          {phase.message}
        </p>
        {approval && (
          <p className="text-ink-muted mb-4 text-[0.8125rem]">{t("signin.approvalNote")}</p>
        )}
        {!approval && <div className="mb-3" />}
        <ModalFooter>
          {canChooseOther && (
            <button
              type="button"
              className={cn(BUTTON_SMALL_QUIET, "mr-auto -ml-2.5 px-2.5")}
              onClick={() => {
                playSound("click");
                setPhase({ kind: "choose" });
              }}
            >
              {t("signin.back")}
            </button>
          )}
          <button
            ref={approval ? errorPrimaryRef : undefined}
            type="button"
            autoFocus={approval}
            className={BUTTON_QUIET}
            onClick={() => {
              playSound("click");
              onClose();
            }}
          >
            {t("common.close")}
          </button>
          {!approval && (
            <button
              ref={errorPrimaryRef}
              type="button"
              autoFocus
              className={BUTTON_SOFT}
              onClick={() => {
                playSound("click");
                if (phase.recheckVault || phase.code === null || phase.code === "vault_locked") {
                  setPhase({ kind: "checking" });
                  setCheckAttempt((n) => n + 1);
                } else {
                  void start(method);
                }
              }}
            >
              {t("common.tryAgain")}
            </button>
          )}
        </ModalFooter>
      </>
    );
  }

  if (phase.kind === "checking" || phase.kind === "choose") {
    return (
      <>
        <ModalHeader
          title={title}
          description={
            account ? t("signin.againDescription", { name: account.username }) : undefined
          }
          className="mb-4"
        />
        {phase.kind === "choose" ? (
          <div className="flex flex-col gap-2">
            <button
              ref={(el) => {
                if (el) methodRefs.current.set("browser", el);
                else methodRefs.current.delete("browser");
              }}
              type="button"
              autoFocus={method === "browser"}
              className={cn(BUTTON_PRIMARY, "min-h-11 w-full justify-center px-4 text-[0.875rem]")}
              onClick={() => {
                playSound("click");
                void start("browser");
              }}
            >
              {t("signin.method.browserAction")}
            </button>
            <button
              ref={(el) => {
                if (el) methodRefs.current.set("phone", el);
                else methodRefs.current.delete("phone");
              }}
              type="button"
              autoFocus={method === "phone"}
              className={cn(BUTTON_SOFT, "min-h-11 w-full justify-center px-4 text-[0.875rem]")}
              onClick={() => {
                playSound("click");
                void start("phone");
              }}
            >
              {t("signin.method.phone")}
            </button>
          </div>
        ) : (
          <div className="min-h-[6rem]" />
        )}
        <div className="mt-3.5 flex justify-end">
          <button
            type="button"
            className={BUTTON_SMALL_QUIET}
            onClick={() => {
              playSound("click");
              onClose();
            }}
          >
            {t("common.cancel")}
          </button>
        </div>
      </>
    );
  }

  const finishing = phase.stage === "finishing";

  if (method === "phone") {
    const shortUrl = devicePrompt ? shortVerificationUrl(devicePrompt.verificationUri) : null;
    const phoneDescription = account
      ? `${t("signin.againDescription", { name: account.username })}${shortUrl ? ` · ${shortUrl}` : ""}`
      : (shortUrl ?? undefined);
    return (
      <div className="text-center">
        <ModalHeader
          title={t("signin.phoneTitle")}
          description={phoneDescription}
          className="mb-3.5 text-center"
        />

        {finishing ? (
          <p aria-live="polite" className="text-graphite mb-4 min-h-6 text-[0.9375rem]">
            {t("signin.stage.finishing")}
          </p>
        ) : devicePrompt ? (
          <div className="flex flex-col items-center">
            {qrSvg ? (
              <div className="ring-graphite/12 mb-3 size-36 rounded-2xl bg-[#fbf7f0] p-3 shadow-2xs ring-1 forced-color-adjust-none">
                <svg
                  viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={t("signin.phone.qrLabel")}
                  data-qr-code=""
                  className="size-full forced-color-adjust-none"
                >
                  <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#fbf7f0" />
                  <path d={qrSvg.path} fill="#1c1917" />
                </svg>
              </div>
            ) : (
              shortUrl && (
                <p className="text-graphite mb-3 text-[0.9375rem] font-medium">{shortUrl}</p>
              )
            )}
            <button
              type="button"
              disabled={cancelling}
              onClick={copyDeviceCode}
              className={cn(
                FIELD_COMPACT,
                "dock-item inline-flex w-auto items-center gap-2.5 rounded-xl px-3.5 py-1.5",
              )}
            >
              <code
                data-device-code=""
                className="font-mono text-[0.9375rem] font-semibold tracking-[0.14em] tabular-nums"
              >
                {normalizeDeviceCode(devicePrompt.userCode)}
              </code>
              <span className="text-ink-muted text-[0.75rem] font-normal">
                {copied ? t("signin.phone.copied") : t("signin.phone.copy")}
              </span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center py-3">
            <div aria-hidden className="bg-sand/60 mb-3 size-36 animate-pulse rounded-2xl" />
            <p aria-live="polite" className="text-ink-muted text-[0.8125rem]">
              {t("signin.phone.preparing")}
            </p>
          </div>
        )}

        <div className="border-graphite/10 mt-4 flex items-center justify-between border-t pt-3">
          <button
            type="button"
            disabled={finishing || cancelling}
            className={cn(BUTTON_SMALL_QUIET, "-ml-2 px-2.5")}
            onClick={switchToChoose}
          >
            {t("signin.back")}
          </button>
          <button
            type="button"
            disabled={cancelling}
            aria-busy={cancelling || undefined}
            className={cn(BUTTON_SMALL_QUIET, "-mr-2 px-2.5")}
            onClick={() => {
              if (cancelling) return;
              setCancelling(true);
              playSound("click");
              void cancelRef.current?.(true);
            }}
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <ModalHeader
        title={title}
        description={account ? t("signin.againDescription", { name: account.username }) : undefined}
        className="mb-4"
      />
      <p aria-live="polite" className="text-graphite mb-5 min-h-6 text-[0.9375rem]">
        {t(STAGE_TEXT[phase.stage])}
      </p>
      <div className="border-graphite/10 flex items-center justify-between border-t pt-3">
        <button
          type="button"
          disabled={finishing || cancelling}
          className={cn(BUTTON_SMALL_QUIET, "-ml-2 px-2.5")}
          onClick={switchToChoose}
        >
          {t("signin.back")}
        </button>
        <button
          type="button"
          disabled={cancelling}
          aria-busy={cancelling || undefined}
          className={cn(BUTTON_SMALL_QUIET, "-mr-2 px-2.5")}
          onClick={() => {
            if (cancelling) return;
            setCancelling(true);
            playSound("click");
            void cancelRef.current?.(true);
          }}
        >
          {t("common.cancel")}
        </button>
      </div>
    </>
  );
}
