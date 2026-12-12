import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  filterVersions,
  MAX_NAME_CHARS,
  releaseDay,
  validateName,
} from "@/features/launcher/profileUi";
import { useT } from "@/lib/i18n";
import { describeError } from "@/lib/i18n/errors";
import {
  LOADER_NAMES,
  profilesApi,
  type LoaderOption,
  type ProfileSummary,
  type ProfilesApi,
  type ProfilesSnapshot,
  type VersionCatalog,
} from "@/lib/profiles/api";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { Modal, ModalHeader } from "./Modal";
import {
  BUTTON_PRIMARY,
  BUTTON_SMALL_DANGER,
  BUTTON_SMALL_QUIET,
  BUTTON_SMALL_SOFT,
  BUTTON_SOFT,
  FIELD_COMPACT,
} from "./modalStyles";

interface Props {
  /** The profile being edited; `null` keeps the dialog closed. */
  profile: ProfileSummary | null;
  /** All profiles in Clade, so duplicate checks exclude `profile.id` and allow case-only renames. */
  profiles: readonly ProfileSummary[];
  /** True while this profile's game is launching or running. */
  running?: boolean;
  verifyDisabled?: boolean;
  removeDisabled?: boolean;
  onClose: () => void;
  onUpdated: (snapshot: ProfilesSnapshot) => void;
  onVerify: () => void;
  onRemove: () => void;
  api?: ProfilesApi;
}

type CatalogState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: VersionCatalog };

/**
 * Minimalist per-profile sheet: Name, Minecraft version, two quick file buttons (Open folder,
 * Verify files), and Remove / Done.
 */
export function ProfileDialog({
  profile,
  profiles,
  running = false,
  verifyDisabled = false,
  removeDisabled = false,
  onClose,
  onUpdated,
  onVerify,
  onRemove,
  api = profilesApi,
}: Props) {
  const [shown, setShown] = useState(profile);
  const [wasOpen, setWasOpen] = useState(profile !== null);
  const [session, setSession] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  if (profile && profile !== shown) {
    setShown(profile);
  }
  const isOpen = profile !== null;
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setSession((n) => n + 1);
    setSaving(false);
    setDirty(false);
  } else if ((saving || dirty) && profile && shown && profile.id !== shown.id) {
    setSaving(false);
    setDirty(false);
  }

  const current = profile ?? shown;

  return (
    <Modal
      open={isOpen}
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      className="!px-6 !py-5 sm:max-w-[25rem]"
      locked={saving}
      closeOnBackdrop={!dirty}
    >
      {current && (
        <Body
          key={`${current.id}:${session}`}
          active={isOpen}
          profile={current}
          profiles={profiles}
          running={running}
          verifyDisabled={verifyDisabled}
          removeDisabled={removeDisabled}
          saving={saving}
          setSaving={setSaving}
          setDirty={setDirty}
          onClose={onClose}
          onUpdated={onUpdated}
          onVerify={onVerify}
          onRemove={onRemove}
          api={api}
        />
      )}
    </Modal>
  );
}

interface BodyProps {
  active: boolean;
  profile: ProfileSummary;
  profiles: readonly ProfileSummary[];
  running: boolean;
  verifyDisabled: boolean;
  removeDisabled: boolean;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  setDirty: (dirty: boolean) => void;
  onClose: () => void;
  onUpdated: (snapshot: ProfilesSnapshot) => void;
  onVerify: () => void;
  onRemove: () => void;
  api: ProfilesApi;
}

function Body({
  active,
  profile,
  profiles,
  running,
  verifyDisabled,
  removeDisabled,
  saving,
  setSaving,
  setDirty,
  onClose,
  onUpdated,
  onVerify,
  onRemove,
  api,
}: BodyProps) {
  const t = useT();
  const otherNames = useMemo(
    () => profiles.filter((p) => p.id !== profile.id).map((p) => p.name),
    [profiles, profile.id],
  );

  const [prevProfileName, setPrevProfileName] = useState(profile.name);
  const [name, setName] = useState(profile.name);
  const [nameTouched, setNameTouched] = useState(false);
  if (profile.name !== prevProfileName) {
    setPrevProfileName(profile.name);
    setName(profile.name);
    setNameTouched(false);
  }

  const [prevProfileMc, setPrevProfileMc] = useState(profile.minecraft);
  const [mc, setMc] = useState(profile.minecraft);
  const [prevProfileLoaderVer, setPrevProfileLoaderVer] = useState(profile.loaderVersion);
  const [includeSnapshots, setIncludeSnapshots] = useState(false);
  const [customLoaderVersion, setCustomLoaderVersion] = useState<string | null>(null);
  if (profile.minecraft !== prevProfileMc) {
    setPrevProfileMc(profile.minecraft);
    setMc(profile.minecraft);
    setCustomLoaderVersion(null);
  }
  if (profile.loaderVersion !== prevProfileLoaderVer) {
    setPrevProfileLoaderVer(profile.loaderVersion);
    setCustomLoaderVersion(null);
  }

  const [reload, setReload] = useState(0);
  const [catalogResult, setCatalogResult] = useState<{
    key: number;
    state: Exclude<CatalogState, { status: "loading" }>;
  } | null>(null);
  const [loaderResult, setLoaderResult] = useState<{
    mc: string;
    options: LoaderOption[] | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  const saveSeqRef = useRef(0);
  const openFolderSeqRef = useRef(0);
  const openFolderInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    activeRef.current = active;
    if (!active) {
      openFolderInFlightRef.current = false;
      saveSeqRef.current += 1;
      openFolderSeqRef.current += 1;
    }
  }, [active]);

  const catalog = useMemo<CatalogState>(
    () => (catalogResult?.key === reload ? catalogResult.state : { status: "loading" }),
    [catalogResult, reload],
  );

  useEffect(() => {
    let cancelled = false;
    api.versionCatalog().then(
      (data) => {
        if (!cancelled) setCatalogResult({ key: reload, state: { status: "ready", data } });
      },
      (e: unknown) => {
        if (!cancelled) {
          setCatalogResult({
            key: reload,
            state: { status: "error", message: describeError("catalog", e) },
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reload, api]);

  const versionOptions = useMemo(() => {
    if (catalog.status !== "ready") return [];
    const base = filterVersions(catalog.data.entries, includeSnapshots ? "all" : "releases");
    const list = [...base];
    for (const targetId of [mc, profile.minecraft]) {
      if (targetId && !list.some((e) => e.id === targetId)) {
        const exact = catalog.data.entries.find((e) => e.id === targetId);
        list.unshift(exact ?? { id: targetId, kind: "release" as const, releaseTime: "" });
      }
    }
    return list;
  }, [catalog, includeSnapshots, mc, profile.minecraft]);

  const moddedLoader = profile.kind === "modded" ? profile.loader : null;
  const versionChanged = mc !== profile.minecraft;

  useEffect(() => {
    if (!moddedLoader || !mc) return;
    let cancelled = false;
    api.loaderOptions(mc).then(
      (options) => {
        if (!cancelled) setLoaderResult({ mc, options });
      },
      () => {
        if (!cancelled) setLoaderResult({ mc, options: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [moddedLoader, mc, api]);

  const loaderForMc = loaderResult?.mc === mc ? loaderResult : null;
  const loadingLoaders = moddedLoader !== null && loaderForMc === null;
  const loaderFailed = loaderForMc !== null && loaderForMc.options === null;
  const currentLoader = moddedLoader
    ? loaderForMc?.options?.find((o) => o.loader === moddedLoader)
    : undefined;

  const loaderVersionOffers = useMemo(() => {
    if (!currentLoader || currentLoader.status !== "ok") return [];
    const list = [...currentLoader.versions];
    if (
      !versionChanged &&
      profile.loaderVersion &&
      !list.some((v) => v.version === profile.loaderVersion)
    ) {
      list.unshift({ version: profile.loaderVersion, channel: "stable" });
    }
    return list;
  }, [currentLoader, versionChanged, profile.loaderVersion]);

  const defaultLoaderVersion = versionChanged
    ? (currentLoader?.recommended ?? currentLoader?.versions[0]?.version ?? null)
    : (profile.loaderVersion ??
      currentLoader?.recommended ??
      currentLoader?.versions[0]?.version ??
      null);

  const chosenLoaderVersion =
    customLoaderVersion !== null &&
    loaderVersionOffers.some((v) => v.version === customLoaderVersion)
      ? customLoaderVersion
      : defaultLoaderVersion;

  const loaderVersionChanged =
    moddedLoader !== null &&
    chosenLoaderVersion !== null &&
    chosenLoaderVersion !== profile.loaderVersion;

  const trimmed = name.trim();
  const nameChanged = trimmed !== profile.name;
  const isDirty = nameChanged || versionChanged || loaderVersionChanged;

  useEffect(() => {
    setDirty(isDirty);
  }, [isDirty, setDirty]);

  const nameError = validateName(name, otherNames);
  const showNameError = nameError !== null && (nameTouched || nameError !== "validate.nameEmpty");

  const loaderIssue =
    moddedLoader && versionChanged && !loadingLoaders
      ? loaderFailed
        ? t("create.loaderCheckFailed")
        : currentLoader && currentLoader.status !== "ok"
          ? currentLoader.status === "none"
            ? t("create.loaderNone", { loader: LOADER_NAMES[moddedLoader], minecraft: mc })
            : t("create.loaderUnchecked", { loader: LOADER_NAMES[moddedLoader] })
          : null
      : null;

  const needsLoaderVerify = versionChanged || loaderVersionChanged;
  const canSave =
    isDirty &&
    !running &&
    !saving &&
    nameError === null &&
    (!needsLoaderVerify ||
      moddedLoader === null ||
      (!loadingLoaders && currentLoader?.status === "ok" && !!chosenLoaderVersion));

  const saveChanges = async (e: FormEvent) => {
    e.preventDefault();
    setNameTouched(true);
    if (!isDirty) {
      playSound("click");
      onClose();
      return;
    }
    if (!canSave) return;

    const seq = ++saveSeqRef.current;
    setSaving(true);
    setError(null);

    try {
      if (nameChanged) {
        const renamedSnapshot = await api.rename(profile.id, trimmed);
        if (!mountedRef.current || !activeRef.current || saveSeqRef.current !== seq) return;
        onUpdated(renamedSnapshot);
      }
      if (versionChanged || loaderVersionChanged) {
        const choice =
          moddedLoader && chosenLoaderVersion
            ? ({ mode: "pinned", version: chosenLoaderVersion } as const)
            : null;
        const versionSnapshot = await api.setVersion(profile.id, mc, choice);
        if (!mountedRef.current || !activeRef.current || saveSeqRef.current !== seq) return;
        onUpdated(versionSnapshot);
      }
      playSound("primary");
      setSaving(false);
      setDirty(false);
      onClose();
    } catch (err: unknown) {
      if (!mountedRef.current || !activeRef.current || saveSeqRef.current !== seq) return;
      setSaving(false);
      setError(describeError("profile", err));
    }
  };

  const openFolder = () => {
    if (openFolderInFlightRef.current) return;
    openFolderInFlightRef.current = true;
    playSound("click");
    const seq = ++openFolderSeqRef.current;
    setError(null);
    api.openFolder(profile.id).then(
      () => {
        if (openFolderSeqRef.current === seq) openFolderInFlightRef.current = false;
      },
      (e: unknown) => {
        if (openFolderSeqRef.current === seq) openFolderInFlightRef.current = false;
        if (!mountedRef.current || !activeRef.current || openFolderSeqRef.current !== seq) return;
        setError(describeError("profile", e));
      },
    );
  };

  const formatVersionItem = (v: string) =>
    moddedLoader ? `${v} · ${LOADER_NAMES[moddedLoader]}` : v;

  return (
    <form onSubmit={(e) => void saveChanges(e)} className="flex flex-col gap-3.5" noValidate>
      <ModalHeader title={t("profileModal.details")} className="mb-0.5" />

      {/* Name */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="profile-edit-name" className="text-graphite shrink-0 text-[0.875rem]">
            {t("create.name")}
          </label>
          <input
            id="profile-edit-name"
            value={name}
            disabled={running || saving}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onBlur={() => setNameTouched(true)}
            autoComplete="off"
            spellCheck={false}
            maxLength={80}
            aria-invalid={showNameError ? true : undefined}
            aria-describedby={showNameError ? "profile-edit-name-error" : undefined}
            className={cn(FIELD_COMPACT, "w-[12.5rem] px-3")}
          />
        </div>
        {showNameError && (
          <p
            id="profile-edit-name-error"
            role="alert"
            className="text-clay-deep text-right text-[0.8125rem]"
          >
            {t(nameError, { max: MAX_NAME_CHARS })}
          </p>
        )}
      </div>

      {/* Version */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span id="profile-edit-mc-label" className="text-graphite shrink-0 text-[0.875rem]">
              {t("profileModal.version")}
            </span>
            <button
              type="button"
              disabled={running || saving || catalog.status !== "ready"}
              aria-pressed={includeSnapshots}
              onClick={() => {
                playSound("click");
                setIncludeSnapshots((prev) => !prev);
                setError(null);
              }}
              className={cn(
                "dock-item focus-visible:ring-ring focus-visible:ring-offset-card min-h-7 shrink-0 cursor-default rounded-lg border px-2 py-0.5 text-[0.75rem] font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50",
                includeSnapshots
                  ? "border-clay/35 bg-clay/[0.12] text-clay-deep dark:border-clay-soft/40 dark:bg-clay-soft/15 dark:text-cream forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]"
                  : "border-sand-border bg-sand/70 text-ink-muted hover:bg-sand hover:text-graphite",
              )}
            >
              {t("create.showSnapshots")}
            </button>
          </div>
          {catalog.status === "ready" ? (
            <Select
              value={mc}
              disabled={running || saving || versionOptions.length === 0}
              onValueChange={(v) => {
                if (typeof v === "string") {
                  playSound("select");
                  setMc(v);
                  setCustomLoaderVersion(null);
                  setError(null);
                }
              }}
              items={versionOptions.map((e) => ({
                value: e.id,
                label: formatVersionItem(e.id),
              }))}
            >
              <SelectTrigger
                aria-labelledby="profile-edit-mc-label"
                className={cn(FIELD_COMPACT, "w-[12.5rem] justify-between pr-2.5 pl-3 font-medium")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                align="end"
                alignItemWithTrigger={false}
                sideOffset={6}
                className="max-h-[min(16rem,var(--available-height))] rounded-xl"
              >
                {versionOptions.map((e) => (
                  <SelectItem key={e.id} value={e.id} className="rounded-lg py-1.5 pl-2.5">
                    <span data-version-id="" className="shrink-0 font-medium">
                      {e.id}
                    </span>
                    {e.releaseTime && (
                      <span className="text-cream/70 ml-auto shrink-0 pl-3 text-[0.75rem] tabular-nums">
                        {releaseDay(e.releaseTime)}
                      </span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div
              className={cn(
                FIELD_COMPACT,
                "text-ink-muted flex w-[12.5rem] items-center justify-between px-3",
              )}
              aria-live="polite"
            >
              <span className="truncate">{formatVersionItem(profile.minecraft)}</span>
              {catalog.status === "error" && (
                <button
                  type="button"
                  onClick={() => {
                    playSound("click");
                    setReload((n) => n + 1);
                  }}
                  className="text-clay-deep shrink-0 text-[0.75rem] underline underline-offset-2"
                >
                  {t("common.tryAgain")}
                </button>
              )}
            </div>
          )}
        </div>
        <span className="sr-only" aria-live="polite">
          {moddedLoader && !loadingLoaders && currentLoader?.status === "ok"
            ? t("create.loaderReady", { loader: LOADER_NAMES[moddedLoader] })
            : ""}
        </span>
        {moddedLoader && loaderVersionOffers.length > 0 && (
          <div className="flex items-center justify-between gap-3 pt-1.5">
            <span id="profile-edit-loader-label" className="text-graphite shrink-0 text-[0.875rem]">
              {t("profileModal.loaderVersionFor", { loader: LOADER_NAMES[moddedLoader] })}
            </span>
            <Select
              value={chosenLoaderVersion}
              disabled={running || saving}
              onValueChange={(v) => {
                if (typeof v === "string") {
                  playSound("select");
                  setCustomLoaderVersion(v === defaultLoaderVersion ? null : v);
                  setError(null);
                }
              }}
              items={loaderVersionOffers.map((v) => ({
                value: v.version,
                label:
                  v.version === currentLoader?.recommended
                    ? t("create.loaderRecommended", { version: v.version })
                    : v.version,
              }))}
            >
              <SelectTrigger
                aria-labelledby="profile-edit-loader-label"
                className={cn(FIELD_COMPACT, "w-[12.5rem] justify-between pr-2.5 pl-3 font-medium")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                align="end"
                alignItemWithTrigger={false}
                sideOffset={6}
                className="max-h-[min(14rem,var(--available-height))] rounded-xl"
              >
                {loaderVersionOffers.map((v) => (
                  <SelectItem key={v.version} value={v.version} className="rounded-lg py-1.5">
                    {v.version === currentLoader?.recommended
                      ? t("create.loaderRecommended", { version: v.version })
                      : v.version}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {loaderIssue && (
          <p role="alert" className="text-clay-deep text-right text-[0.8125rem]">
            {loaderIssue}
          </p>
        )}
      </div>

      {/* Quick file actions */}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={openFolder}
          className={cn(BUTTON_SMALL_SOFT, "flex-1 justify-center text-center")}
        >
          {t("profileModal.openFolder")}
        </button>
        <button
          type="button"
          disabled={verifyDisabled || saving || isDirty}
          onClick={() => {
            playSound("click");
            onVerify();
          }}
          className={cn(BUTTON_SMALL_SOFT, "flex-1 justify-center text-center")}
        >
          {t("profile.verify")}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-clay-deep text-[0.8125rem] leading-snug">
          {error}
        </p>
      )}

      <div className="border-graphite/10 mt-1.5 flex items-center justify-between gap-2 border-t pt-3.5">
        <button
          type="button"
          disabled={removeDisabled || saving}
          className={cn(BUTTON_SMALL_DANGER, "-ml-2.5 px-2.5 text-[0.875rem]")}
          onClick={() => {
            playSound("click");
            onRemove();
          }}
        >
          {t("profileModal.removeShort")}
        </button>

        <div className="flex items-center gap-2">
          {isDirty ? (
            <>
              <button
                type="button"
                disabled={saving}
                className={BUTTON_SMALL_QUIET}
                onClick={() => {
                  playSound("click");
                  onClose();
                }}
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={!canSave}
                className={cn(
                  BUTTON_PRIMARY,
                  "min-h-10 rounded-[1rem] px-4 py-1.5 text-[0.875rem]",
                )}
              >
                {saving ? t("profileModal.saving") : t("profileModal.save")}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={saving}
              className={cn(BUTTON_SOFT, "min-h-10 rounded-[1rem] px-4 py-1.5 text-[0.875rem]")}
              onClick={() => {
                playSound("click");
                onClose();
              }}
            >
              {t("common.done")}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
