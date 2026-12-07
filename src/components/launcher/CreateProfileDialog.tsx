import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  defaultVersion,
  filterVersions,
  MAX_NAME_CHARS,
  releaseDay,
  validateName,
} from "@/features/launcher/profileUi";
import { useT } from "@/lib/i18n";
import { describeError } from "@/lib/i18n/errors";
import {
  LOADER_NAMES,
  LOADER_ORDER,
  profilesApi,
  type LoaderKind,
  type LoaderOption,
  type NewProfileRequest,
  type ProfilesApi,
  type ProfilesSnapshot,
  type VersionCatalog,
} from "@/lib/profiles/api";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { Modal, ModalHeader } from "./Modal";
import { BUTTON_PRIMARY, BUTTON_SMALL_QUIET, FIELD, FIELD_COMPACT } from "./modalStyles";
import { Segmented } from "./Segmented";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names of existing profiles, for instant duplicate feedback (the backend checks again). */
  existingNames: readonly string[];
  onCreated: (snapshot: ProfilesSnapshot) => void;
  /** Injectable for tests; the real backend by default. */
  api?: ProfilesApi;
}

type BuildChoice = "vanilla" | LoaderKind;

type CatalogState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: VersionCatalog };

/** Minimalist profile creation sheet: Name, Version, one loader bar, and Create. */
export function CreateProfileDialog({
  open,
  onOpenChange,
  existingNames,
  onCreated,
  api = profilesApi,
}: Props) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const [session, setSession] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    setSubmitting(false);
    if (open) setSession((s) => s + 1);
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      className="!px-6 !py-5 sm:max-w-[26rem]"
      initialFocus={nameRef}
      locked={submitting}
      closeOnBackdrop={false}
    >
      <ProfileForm
        key={session}
        open={open}
        nameRef={nameRef}
        existingNames={existingNames}
        api={api}
        submitting={submitting}
        setSubmitting={setSubmitting}
        onCancel={() => {
          playSound("click");
          onOpenChange(false);
        }}
        onCreated={(snapshot) => {
          onCreated(snapshot);
          onOpenChange(false);
        }}
      />
    </Modal>
  );
}

interface FormProps {
  open: boolean;
  nameRef: RefObject<HTMLInputElement | null>;
  existingNames: readonly string[];
  api: ProfilesApi;
  submitting: boolean;
  setSubmitting: (submitting: boolean) => void;
  onCancel: () => void;
  onCreated: (snapshot: ProfilesSnapshot) => void;
}

function ProfileForm({
  open,
  nameRef,
  existingNames,
  api,
  submitting,
  setSubmitting,
  onCancel,
  onCreated,
}: FormProps) {
  const t = useT();
  const activeRef = useRef(open);
  const submitTokenRef = useRef(0);
  const inFlightSubmitRef = useRef(false);
  const mcTriggerRef = useRef<HTMLButtonElement>(null);
  const pendingCatalogFocusRef = useRef(false);

  useLayoutEffect(() => {
    activeRef.current = open;
    if (!open) {
      inFlightSubmitRef.current = false;
      submitTokenRef.current += 1;
    }
    return () => {
      activeRef.current = false;
      inFlightSubmitRef.current = false;
      submitTokenRef.current += 1;
    };
  }, [open]);

  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [reload, setReload] = useState(0);
  const [loaderReload, setLoaderReload] = useState(0);
  const [catalogResult, setCatalogResult] = useState<{
    key: number;
    state: Exclude<CatalogState, { status: "loading" }>;
  } | null>(null);
  const [mc, setMc] = useState<string | null>(null);
  const [includeSnapshots, setIncludeSnapshots] = useState(false);
  const [build, setBuild] = useState<BuildChoice>("vanilla");
  const [customLoaderVersion, setCustomLoaderVersion] = useState<string | null>(null);
  const [loaderResult, setLoaderResult] = useState<{
    mc: string;
    options: LoaderOption[] | null;
  } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const catalog = useMemo<CatalogState>(
    () => (catalogResult?.key === reload ? catalogResult.state : { status: "loading" }),
    [catalogResult, reload],
  );

  useEffect(() => {
    if (!pendingCatalogFocusRef.current || catalog.status === "loading") return;
    pendingCatalogFocusRef.current = false;
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) return;
    if (catalog.status === "ready") mcTriggerRef.current?.focus();
    else nameRef.current?.focus();
  }, [catalog.status, nameRef]);

  useEffect(() => {
    let cancelled = false;
    api.versionCatalog().then(
      (data) => {
        if (cancelled) return;
        setCatalogResult({ key: reload, state: { status: "ready", data } });
        setMc(defaultVersion(data, filterVersions(data.entries, "releases"), "releases"));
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

  const filterMode = includeSnapshots ? "all" : "releases";
  const shown = useMemo(
    () => (catalog.status === "ready" ? filterVersions(catalog.data.entries, filterMode) : []),
    [catalog, filterMode],
  );
  const selectedMc =
    catalog.status === "ready"
      ? mc && shown.some((e) => e.id === mc)
        ? mc
        : defaultVersion(catalog.data, shown, filterMode)
      : mc;

  const isModded = build !== "vanilla";

  useEffect(() => {
    if (!isModded || !selectedMc) return;
    let cancelled = false;
    api.loaderOptions(selectedMc).then(
      (options) => {
        if (!cancelled) setLoaderResult({ mc: selectedMc, options });
      },
      () => {
        if (!cancelled) setLoaderResult({ mc: selectedMc, options: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isModded, selectedMc, loaderReload, api]);

  const loaderForMc = loaderResult?.mc === selectedMc ? loaderResult : null;
  const options = loaderForMc?.options ?? [];
  const loaderFailed = isModded && loaderForMc !== null && loaderForMc.options === null;
  const loadingLoaders = isModded && !!selectedMc && loaderForMc === null;
  const currentLoader = isModded ? options.find((o) => o.loader === build) : undefined;
  const defaultLoaderVersion =
    currentLoader?.recommended ?? currentLoader?.versions[0]?.version ?? null;
  const chosenLoaderVersion =
    customLoaderVersion !== null &&
    currentLoader?.versions.some((v) => v.version === customLoaderVersion)
      ? customLoaderVersion
      : defaultLoaderVersion;

  const nameError = validateName(name, existingNames);
  const showNameError = nameTouched && nameError;

  const canSubmit =
    !submitting &&
    !nameError &&
    catalog.status === "ready" &&
    !!selectedMc &&
    (!isModded || (!loadingLoaders && currentLoader?.status === "ok" && !!chosenLoaderVersion));

  const submit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    setNameTouched(true);
    if (!open || !canSubmit || !selectedMc || inFlightSubmitRef.current) return;
    inFlightSubmitRef.current = true;
    const request: NewProfileRequest = {
      name: name.trim(),
      minecraft: selectedMc,
      profile:
        build === "vanilla"
          ? { type: "vanilla" }
          : {
              type: "modded",
              loader: build,
              loader_version: { mode: "pinned", version: chosenLoaderVersion as string },
            },
    };
    const token = ++submitTokenRef.current;
    setSubmitting(true);
    setSubmitError(null);
    api.create(request).then(
      (snapshot) => {
        inFlightSubmitRef.current = false;
        if (!activeRef.current || submitTokenRef.current !== token) return;
        setSubmitting(false);
        playSound("primary");
        onCreated(snapshot);
      },
      (err: unknown) => {
        inFlightSubmitRef.current = false;
        if (!activeRef.current || submitTokenRef.current !== token) return;
        setSubmitting(false);
        setSubmitError(describeError("profile", err));
      },
    );
  };

  const loaderIssue =
    isModded && !loadingLoaders
      ? loaderFailed
        ? t("create.loaderCheckFailed")
        : currentLoader && currentLoader.status !== "ok"
          ? currentLoader.status === "none"
            ? selectedMc
              ? t("create.loaderNone", { loader: LOADER_NAMES[build], minecraft: selectedMc })
              : t("create.loaderNoneAny", { loader: LOADER_NAMES[build] })
            : t("create.loaderUnchecked", { loader: LOADER_NAMES[build] })
          : null
      : null;

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
      <ModalHeader title={t("create.title")} className="mb-0.5" />

      {/* Name */}
      <div className="flex flex-col gap-1">
        <input
          ref={nameRef}
          id="profile-name"
          aria-label={t("create.name")}
          disabled={submitting}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSubmitError(null);
          }}
          onBlur={() => setNameTouched(true)}
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          placeholder={t("create.namePlaceholder")}
          aria-invalid={showNameError ? true : undefined}
          aria-describedby={showNameError ? "profile-name-error" : undefined}
          className={cn(FIELD, "h-10")}
        />
        {showNameError && (
          <p id="profile-name-error" role="alert" className="text-clay-deep text-[0.8125rem]">
            {t(nameError, { max: MAX_NAME_CHARS })}
          </p>
        )}
      </div>

      {/* Version */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span id="mc-version-label" className="text-graphite shrink-0 text-[0.875rem]">
              {t("create.versionShort")}
            </span>
            <button
              type="button"
              disabled={submitting || catalog.status !== "ready"}
              aria-pressed={includeSnapshots}
              onClick={() => {
                playSound("click");
                setIncludeSnapshots((prev) => !prev);
                setCustomLoaderVersion(null);
                setSubmitError(null);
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
              value={selectedMc}
              disabled={submitting || shown.length === 0}
              onValueChange={(v) => {
                if (typeof v === "string") {
                  playSound("select");
                  setMc(v);
                  setCustomLoaderVersion(null);
                  setSubmitError(null);
                }
              }}
              items={shown.map((e) => ({ value: e.id, label: e.id }))}
            >
              <SelectTrigger
                ref={mcTriggerRef}
                aria-labelledby="mc-version-label"
                className={cn(FIELD_COMPACT, "w-[12.5rem] justify-between pr-2.5 pl-3 font-medium")}
              >
                <SelectValue placeholder={t("create.choose")} />
              </SelectTrigger>
              <SelectContent
                align="end"
                alignItemWithTrigger={false}
                sideOffset={6}
                className="max-h-[min(16rem,var(--available-height))] rounded-xl p-1"
              >
                {shown.map((e) => (
                  <SelectItem key={e.id} value={e.id} className="rounded-lg py-1.5 pl-2.5">
                    <span data-version-id="" className="shrink-0 font-medium">
                      {e.id}
                    </span>
                    <span className="text-cream/70 ml-auto shrink-0 pl-3 text-[0.75rem] tabular-nums">
                      {releaseDay(e.releaseTime)}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div
              className={cn(FIELD_COMPACT, "text-ink-muted flex w-[12.5rem] items-center px-3")}
              aria-live="polite"
            >
              {catalog.status === "loading" ? t("create.loading") : t("create.unavailable")}
            </div>
          )}
        </div>
        {catalog.status === "error" && (
          <p role="alert" className="text-clay-deep text-[0.8125rem]">
            {catalog.message}{" "}
            <button
              type="button"
              className="focus-visible:ring-ring underline underline-offset-2 outline-hidden focus-visible:ring-2"
              onClick={() => {
                playSound("click");
                pendingCatalogFocusRef.current = true;
                setReload((n) => n + 1);
              }}
            >
              {t("common.tryAgain")}
            </button>
          </p>
        )}
      </div>

      {/* Single unified build / loader bar */}
      <div className="flex flex-col gap-2 pt-0.5">
        <Segmented<BuildChoice>
          compact
          className="w-full justify-between"
          disabled={submitting}
          label={t("create.loaderLabel")}
          value={build}
          onChange={(next) => {
            playSound("click");
            setBuild(next);
            setCustomLoaderVersion(null);
            setSubmitError(null);
          }}
          options={[
            { value: "vanilla", label: t("create.vanillaShort") },
            ...LOADER_ORDER.map((k) => ({
              value: k,
              label: LOADER_NAMES[k],
              disabled:
                loaderForMc?.options != null &&
                loaderForMc.options.find((o) => o.loader === k)?.status === "none",
            })),
          ]}
        />
        <span className="sr-only" aria-live="polite">
          {isModded && !loadingLoaders && currentLoader?.status === "ok"
            ? t("create.loaderReady", { loader: LOADER_NAMES[build] })
            : ""}
        </span>
        {isModded && currentLoader?.status === "ok" && currentLoader.versions.length > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span id="loader-version-label" className="text-graphite shrink-0 text-[0.875rem]">
              {t("create.loaderVersion")}
            </span>
            <Select
              value={chosenLoaderVersion}
              disabled={submitting}
              onValueChange={(v) => {
                if (typeof v === "string") {
                  playSound("select");
                  setCustomLoaderVersion(v === defaultLoaderVersion ? null : v);
                  setSubmitError(null);
                }
              }}
              items={currentLoader.versions.map((v) => ({
                value: v.version,
                label:
                  v.version === currentLoader.recommended
                    ? t("create.loaderRecommended", { version: v.version })
                    : v.version,
              }))}
            >
              <SelectTrigger
                aria-labelledby="loader-version-label"
                className={cn(FIELD_COMPACT, "w-[12.5rem] justify-between pr-2.5 pl-3 font-medium")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                align="end"
                alignItemWithTrigger={false}
                sideOffset={6}
                className="max-h-[min(14rem,var(--available-height))] rounded-xl p-1"
              >
                {currentLoader.versions.map((v) => (
                  <SelectItem key={v.version} value={v.version} className="rounded-lg py-1.5">
                    {v.version === currentLoader.recommended
                      ? t("create.loaderRecommended", { version: v.version })
                      : v.version}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {loaderIssue && (
          <p role="alert" className="text-clay-deep text-[0.8125rem]">
            {loaderIssue}{" "}
            {loaderFailed && (
              <button
                type="button"
                disabled={submitting}
                className="focus-visible:ring-ring underline underline-offset-2 outline-hidden focus-visible:ring-2"
                onClick={() => {
                  playSound("click");
                  setLoaderResult(null);
                  setLoaderReload((n) => n + 1);
                }}
              >
                {t("common.tryAgain")}
              </button>
            )}
          </p>
        )}
      </div>

      {submitError && (
        <p role="alert" className="text-clay-deep text-[0.8125rem]">
          {submitError}
        </p>
      )}

      <div className="border-graphite/10 mt-1.5 flex items-center justify-end gap-2 border-t pt-3.5">
        <button
          type="button"
          disabled={submitting}
          onClick={onCancel}
          className={cn(BUTTON_SMALL_QUIET, "min-h-10 px-3.5 text-[0.875rem]")}
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          className={cn(BUTTON_PRIMARY, "min-h-10 rounded-[1rem] px-5 py-1.5 text-[0.875rem]")}
        >
          {submitting ? t("create.creating") : t("create.submitShort")}
        </button>
      </div>
    </form>
  );
}
