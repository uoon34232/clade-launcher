import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { DialogTitle } from "@/components/ui/dialog";
import type { Account, AccountsApi, AccountsSnapshot } from "@/lib/accounts/api";
import { useT } from "@/lib/i18n";
import { describeError } from "@/lib/i18n/errors";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { AccountAppearance } from "./AccountAppearance";
import { Modal } from "./Modal";
import {
  BUTTON_PRIMARY,
  BUTTON_SMALL_DANGER,
  BUTTON_SMALL_QUIET,
  BUTTON_SOFT,
} from "./modalStyles";
import { PlayerHead } from "./PlayerHead";

interface Props {
  /** The account being managed; `null` keeps the dialog closed. */
  account: Account | null;
  capabilities: AccountsSnapshot["capabilities"];
  onClose: () => void;
  onSignInAgain: (id: string) => void;
  onRemoved: (snapshot: AccountsSnapshot) => void;
  onVaultReset?: (snapshot: AccountsSnapshot) => void;
  api: AccountsApi;
}

/**
 * Minimalist account sheet: head + username, one skin row, open 3D cape carousel, and Sign out /
 * Done. No nested boxes, no UUID clutter, no extra descriptions.
 */
export function AccountDialog({
  account,
  capabilities,
  onClose,
  onRemoved,
  onSignInAgain,
  onVaultReset,
  api,
}: Props) {
  const [shown, setShown] = useState(account);
  const open = account !== null;
  const [wasOpen, setWasOpen] = useState(open);
  const [session, setSession] = useState(0);
  const doneRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [recovering, setRecovering] = useState(false);

  const accountChanged = account !== null && account.id !== shown?.id;
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSession((n) => n + 1);
      setConfirming(false);
      setRecovering(false);
    }
  } else if (accountChanged) {
    setConfirming(false);
    setRecovering(false);
  }
  if (account && account !== shown) setShown(account);
  const current = account ?? shown;

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      className="!px-6 !py-5 sm:max-w-[24.5rem]"
      initialFocus={doneRef}
      locked={open && (confirming || recovering)}
    >
      {current && (
        <Body
          key={`${current.id}:${session}`}
          account={current}
          open={open}
          confirming={confirming}
          setConfirming={setConfirming}
          recovering={recovering}
          setRecovering={setRecovering}
          capabilities={capabilities}
          onClose={onClose}
          onRemoved={onRemoved}
          onSignInAgain={onSignInAgain}
          onVaultReset={onVaultReset}
          api={api}
          doneRef={doneRef}
        />
      )}
    </Modal>
  );
}

function Body({
  account,
  open,
  confirming,
  setConfirming,
  recovering,
  setRecovering,
  capabilities,
  onClose,
  onSignInAgain,
  onRemoved,
  onVaultReset,
  api,
  doneRef,
}: Omit<Props, "account"> & {
  account: Account;
  open: boolean;
  confirming: boolean;
  setConfirming: (confirming: boolean) => void;
  recovering: boolean;
  setRecovering: (recovering: boolean) => void;
  doneRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removeTriggerRef = useRef<HTMLButtonElement>(null);
  const signInAgainRef = useRef<HTMLButtonElement>(null);
  const keepBtnRef = useRef<HTMLButtonElement>(null);
  const restoreRemoveFocus = useRef(false);
  const pendingVaultFocus = useRef<"reset" | "unlock" | null>(null);
  const [unlockFocusSeq, setUnlockFocusSeq] = useState(0);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const inFlightRef = useRef(false);

  useLayoutEffect(() => {
    openRef.current = open;
    if (!open) {
      pendingVaultFocus.current = null;
    }
  }, [open]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!confirming && restoreRemoveFocus.current) {
      restoreRemoveFocus.current = false;
      removeTriggerRef.current?.focus();
    }
  }, [confirming]);

  useEffect(() => {
    if (!open || !pendingVaultFocus.current) return;
    const mode = pendingVaultFocus.current;
    if (mode === "reset" && account.needsSignIn) {
      pendingVaultFocus.current = null;
      (signInAgainRef.current ?? doneRef.current)?.focus();
    } else if (mode === "unlock" && !recovering) {
      pendingVaultFocus.current = null;
      doneRef.current?.focus();
    }
  }, [open, account.needsSignIn, recovering, unlockFocusSeq, doneRef]);

  const remove = () => {
    if (busy || inFlightRef.current) return;
    inFlightRef.current = true;
    playSound("click");
    setBusy(true);
    setError(null);
    api.remove(account.id).then(
      (snapshot) => {
        inFlightRef.current = false;
        if (!mountedRef.current || !openRef.current) return;
        setBusy(false);
        playSound("primary");
        onRemoved(snapshot);
      },
      (e: unknown) => {
        inFlightRef.current = false;
        if (!mountedRef.current || !openRef.current) return;
        setBusy(false);
        setError(describeError("account", e));
        window.queueMicrotask(() => {
          const activeEl = document.activeElement;
          if (!activeEl || activeEl === document.body || activeEl === document.documentElement) {
            keepBtnRef.current?.focus();
          }
        });
      },
    );
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <PlayerHead
          account={account}
          className="ring-graphite/10 size-10 shrink-0 rounded-[0.7rem] ring-1"
        />
        <DialogTitle
          className="min-w-0 flex-1 truncate font-serif text-[1.5rem] leading-tight font-normal tracking-[-0.02em]"
          style={{ fontVariationSettings: '"opsz" 72, "SOFT" 60' }}
        >
          {account.username}
        </DialogTitle>
      </div>

      <AccountAppearance
        account={account}
        skin={capabilities.skin}
        cape={capabilities.cape}
        api={api}
        disabled={confirming || busy}
        setRecovering={setRecovering}
        onUnlockFocus={() => {
          pendingVaultFocus.current = "unlock";
          setUnlockFocusSeq((n) => n + 1);
        }}
        onVaultReset={(snap) => {
          pendingVaultFocus.current = "reset";
          onVaultReset?.(snap);
        }}
      />

      <div className="border-graphite/10 mt-3 border-t pt-3">
        {confirming ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="text-graphite mr-auto min-w-[10rem] flex-1 text-[0.8125rem]">
              {t("accountModal.confirmRemove", { name: account.username })}
            </p>
            <button
              ref={keepBtnRef}
              type="button"
              autoFocus
              disabled={busy}
              className={BUTTON_SMALL_QUIET}
              onClick={() => {
                playSound("click");
                restoreRemoveFocus.current = true;
                setError(null);
                setConfirming(false);
              }}
            >
              {t("accountModal.keepShort")}
            </button>
            <button type="button" disabled={busy} className={BUTTON_SMALL_DANGER} onClick={remove}>
              {busy ? t("accountModal.removing") : t("accountModal.remove")}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              ref={removeTriggerRef}
              type="button"
              disabled={recovering}
              className={cn(BUTTON_SMALL_DANGER, "mr-auto -ml-2.5 px-2.5 text-[0.875rem]")}
              onClick={() => {
                playSound("click");
                setError(null);
                setConfirming(true);
              }}
            >
              {t("accountModal.signOutShort")}
            </button>
            {account.needsSignIn && (
              <button
                ref={signInAgainRef}
                type="button"
                disabled={recovering}
                className={cn(
                  BUTTON_PRIMARY,
                  "min-h-10 rounded-[1rem] px-4 py-1.5 text-[0.875rem]",
                )}
                onClick={() => {
                  playSound("click");
                  onSignInAgain(account.id);
                }}
              >
                {t("common.signInAgain")}
              </button>
            )}
            <button
              ref={doneRef}
              type="button"
              disabled={recovering}
              className={cn(BUTTON_SOFT, "min-h-10 rounded-[1rem] px-4 py-1.5 text-[0.875rem]")}
              onClick={() => {
                playSound("click");
                onClose();
              }}
            >
              {t("common.done")}
            </button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-clay-deep mt-2.5 text-right text-[0.8125rem]">
          {error}
        </p>
      )}
    </>
  );
}
