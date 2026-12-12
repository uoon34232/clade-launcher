import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASE_PHRASES, phraseText } from "@/features/launcher/phrases";
import { NO_ACCOUNTS, type AccountsApi, type AccountsSnapshot } from "@/lib/accounts/api";
import { NO_EMBED, type GameEmbedStatus, type LaunchApi, type LaunchEvent } from "@/lib/launch/api";
import type {
  LoaderOption,
  ProfilesApi,
  ProfilesSnapshot,
  VersionCatalog,
} from "@/lib/profiles/api";
import { BackendError } from "@/lib/ipc";
import { resetUiSettings, saveBehavior } from "@/lib/settings/uiSettings";
import { LauncherHome } from "./LauncherHome";
import { READY_ACCOUNTS, readyAccountsClient } from "@/test/testAccounts";

vi.mock("@/lib/sound/soundService", () => ({ playSound: vi.fn(() => true) }));

const CATALOG: VersionCatalog = {
  entries: [
    { id: "26.4-snapshot-2", kind: "snapshot", releaseTime: "2026-09-29T11:32:57+00:00" },
    { id: "26.3", kind: "release", releaseTime: "2026-09-01T10:00:00+00:00" },
    { id: "1.21.4", kind: "release", releaseTime: "2024-12-03T10:12:57+00:00" },
    { id: "b1.7.3", kind: "old_beta", releaseTime: "2011-07-08T00:00:00+00:00" },
  ],
  latestRelease: "26.3",
  latestSnapshot: "26.4-snapshot-2",
  fetchedAt: 1_700_000_000,
  origin: "network",
  stale: false,
  networkError: null,
};

const OPTIONS: LoaderOption[] = [
  {
    loader: "fabric",
    status: "ok",
    versions: [
      { version: "0.19.5", channel: "stable" },
      { version: "0.18.0", channel: "stable" },
    ],
    recommended: "0.19.5",
    stale: false,
    error: null,
  },
  {
    loader: "forge",
    status: "ok",
    versions: [{ version: "54.1.14", channel: "recommended" }],
    recommended: "54.1.14",
    stale: false,
    error: null,
  },
  {
    loader: "neoforge",
    status: "none",
    versions: [],
    recommended: null,
    stale: false,
    error: null,
  },
  {
    loader: "quilt",
    status: "unavailable",
    versions: [],
    recommended: null,
    stale: false,
    error: "the loader's site could not be reached",
  },
];

const profile = (
  over: Partial<ProfilesSnapshot["profiles"][number]> = {},
): ProfilesSnapshot["profiles"][number] => ({
  id: "survival",
  name: "Survival",
  minecraft: "1.21.4",
  kind: "vanilla",
  loader: null,
  loaderVersion: null,
  ready: false,
  playtimeSeconds: 0,
  ...over,
});

function makeApi(initial: ProfilesSnapshot) {
  let snapshot = initial;
  const list = vi.fn<ProfilesApi["list"]>(() => Promise.resolve(snapshot));
  const select = vi.fn<ProfilesApi["select"]>((id) => {
    snapshot = { ...snapshot, selected: id };
    return Promise.resolve();
  });
  const versionCatalog = vi.fn<ProfilesApi["versionCatalog"]>(() => Promise.resolve(CATALOG));
  const loaderOptions = vi.fn<ProfilesApi["loaderOptions"]>(() => Promise.resolve(OPTIONS));
  const create = vi.fn<ProfilesApi["create"]>((req) => {
    const modded = req.profile.type === "modded" ? req.profile : null;
    const p = profile({
      id: req.name.toLowerCase(),
      name: req.name,
      minecraft: req.minecraft,
      kind: req.profile.type,
      loader: modded ? modded.loader : null,
      loaderVersion:
        modded && modded.loader_version.mode === "pinned" ? modded.loader_version.version : null,
    });
    snapshot = { ...snapshot, profiles: [...snapshot.profiles, p], selected: p.id };
    return Promise.resolve(snapshot);
  });
  const prepare = vi.fn<ProfilesApi["prepare"]>(() => Promise.resolve(snapshot));
  const cancelPrepare = vi.fn<ProfilesApi["cancelPrepare"]>(() => Promise.resolve());
  const onPrepareProgress = vi.fn<ProfilesApi["onPrepareProgress"]>(() =>
    Promise.resolve(() => undefined),
  );
  return {
    list,
    select,
    versionCatalog,
    loaderOptions,
    create,
    rename: vi.fn<ProfilesApi["rename"]>(() => Promise.reject(new Error("not used in this test"))),
    setVersion: vi.fn<ProfilesApi["setVersion"]>(() =>
      Promise.reject(new Error("not used in this test")),
    ),
    openFolder: vi.fn<ProfilesApi["openFolder"]>(() => Promise.resolve()),
    openInstancesFolder: vi.fn<ProfilesApi["openInstancesFolder"]>(() => Promise.resolve()),
    prepare,
    cancelPrepare,
    remove: vi.fn<ProfilesApi["remove"]>(() => Promise.reject(new Error("not used in this test"))),
    onPrepareProgress,
  };
}

function makeAccountsClient(snapshot: AccountsSnapshot = READY_ACCOUNTS): AccountsApi {
  return {
    ...readyAccountsClient(snapshot),
    onChanged: vi.fn<NonNullable<AccountsApi["onChanged"]>>(() => Promise.resolve(() => undefined)),
  };
}

function makeLaunchClient(over: Partial<LaunchApi> = {}) {
  return {
    launch: vi.fn<LaunchApi["launch"]>(() => Promise.resolve()),
    status: vi.fn<LaunchApi["status"]>(() => Promise.resolve([])),
    openLogs: vi.fn<LaunchApi["openLogs"]>(() => Promise.resolve()),
    onState: vi.fn<LaunchApi["onState"]>(() => Promise.resolve(() => undefined)),
    embedStatus: vi.fn<NonNullable<LaunchApi["embedStatus"]>>(() => Promise.resolve(NO_EMBED)),
    setStageBounds: vi.fn<NonNullable<LaunchApi["setStageBounds"]>>(() => Promise.resolve()),
    toggleMaximize: vi.fn<NonNullable<LaunchApi["toggleMaximize"]>>(() =>
      Promise.resolve(NO_EMBED),
    ),
    onEmbedState: vi.fn<NonNullable<LaunchApi["onEmbedState"]>>(() =>
      Promise.resolve(() => undefined),
    ),
    ...over,
  };
}

function renderHome(
  api: ProfilesApi,
  {
    accountsClient = makeAccountsClient(),
    launchClient = makeLaunchClient(),
  }: { accountsClient?: AccountsApi; launchClient?: LaunchApi } = {},
) {
  return render(
    <LauncherHome api={api} accountsClient={accountsClient} launchClient={launchClient} />,
  );
}

const empty: ProfilesSnapshot = { profiles: [], selected: null, totalPlaytimeSeconds: 0 };
const flush = async () => act(async () => void (await Promise.resolve()));
const dialog = () => screen.getByRole("dialog");

beforeEach(async () => {
  await resetUiSettings();
  // jsdom lacks these; the dialog and select primitives expect them.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (q: string) => ({
        matches: false,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }),
    });
  }
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("LauncherHome", () => {
  it("shows the headline and the dock controls", async () => {
    renderHome(makeApi({ profiles: [profile()], selected: "survival", totalPlaytimeSeconds: 0 }), {
      accountsClient: makeAccountsClient(NO_ACCOUNTS),
    });
    await flush();
    expect(BASE_PHRASES.map((p) => phraseText(p))).toContain(
      screen.getByRole("heading", { level: 1 }).textContent,
    );
    // No account yet: the primary action asks to sign in instead of offering a download that would be refused.
    expect(screen.getByRole("button", { name: "Sign in to continue" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add an account" })).toBeTruthy();
  });

  it("shows the selected profile concisely in the dock", async () => {
    const api = makeApi({
      profiles: [
        profile(),
        profile({
          id: "modded",
          name: "Modded",
          minecraft: "1.20.1",
          kind: "modded",
          loader: "fabric",
          loaderVersion: "0.16.9",
        }),
      ],
      selected: "modded",
      totalPlaytimeSeconds: 0,
    });
    renderHome(api);
    await flush();
    const trigger = screen.getByRole("button", { name: "Profile: Modded. Change profile" });
    // The collapsed dock button shows only the profile's name: no version, loader or "Vanilla".
    expect(trigger.textContent).toBe("Modded");
    expect(trigger.textContent).not.toMatch(/Fabric|1\.20\.1|Vanilla|·/);
  });

  it("shows no fake profiles when there is no backend or no profile", async () => {
    const api = makeApi(empty);
    api.list.mockRejectedValueOnce(new Error("no backend"));
    renderHome(api);
    await flush();
    expect(screen.getByRole("button", { name: /Create a profile/ })).toBeTruthy();
    expect(screen.queryByText(/Vanilla 1\./)).toBeNull();
  });

  it("switches the selected profile in the dock and reverts if api.select fails", async () => {
    const second = profile({
      id: "modded",
      name: "Modded",
      minecraft: "1.20.1",
      kind: "modded",
      loader: "fabric",
      loaderVersion: "0.16.9",
    });
    const api = makeApi({
      profiles: [profile(), second],
      selected: "survival",
      totalPlaytimeSeconds: 0,
    });
    renderHome(api);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Profile: Survival. Change profile" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Modded/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Profile: Modded. Change profile" })).toBeTruthy(),
    );
    expect(api.select).toHaveBeenCalledWith("modded");

    api.select.mockRejectedValueOnce(new Error("save failed"));
    fireEvent.click(screen.getByRole("button", { name: "Profile: Modded. Change profile" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Survival/ }));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Profile: Modded. Change profile" })).toBeTruthy(),
    );
  });

  it("shows the unreadable-profiles notice and reports openInstancesFolder failures", async () => {
    const api = makeApi({
      profiles: [],
      selected: null,
      totalPlaytimeSeconds: 0,
      unreadable: ["corrupt-pack"],
      removed: [
        {
          folder: "old-pack",
          name: "Old Pack",
          minecraft: "1.21.4",
          kind: "vanilla",
          loader: null,
          loaderVersion: null,
          playtimeSeconds: 0,
          removedAt: 1_700_000_000,
        },
      ],
    });
    api.openInstancesFolder.mockRejectedValueOnce(new BackendError("cannot open", "open_failed"));
    renderHome(api);
    await flush();

    expect(screen.getByRole("status").textContent).toContain(
      "1 profile folder couldn’t be read (corrupt-pack). Its files were left untouched.",
    );
    expect(screen.queryByRole("button", { name: "Restore…" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open profiles folder" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Windows couldn’t open that folder.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Open profiles folder" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows the removed-profiles notice when empty and opens Restore dialog", async () => {
    const api = makeApi({
      profiles: [],
      selected: null,
      totalPlaytimeSeconds: 0,
      unreadable: [],
      removed: [
        {
          folder: "survival-old",
          name: "Old Survival",
          minecraft: "1.21.4",
          kind: "vanilla",
          loader: null,
          loaderVersion: null,
          playtimeSeconds: 3600,
          removedAt: 1_700_000_000,
        },
      ],
    });
    renderHome(api);
    await flush();

    expect(screen.getByRole("status").textContent).toContain(
      "1 removed profile is kept in this Clade folder.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Restore…" }));
    const d = within(await screen.findByRole("dialog"));
    expect(d.getByText("Removed profiles")).toBeTruthy();
    expect(d.getByText("Old Survival")).toBeTruthy();
  });

  it("tracks framed embed mode: stage bounds, launching veil, modal dismissal and maximize", async () => {
    await saveBehavior({ onLaunch: "embed" });
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 44,
      right: 1280,
      bottom: 720,
      width: 1280,
      height: 676,
      x: 0,
      y: 44,
      toJSON: () => ({}),
    });

    try {
      let emitEmbed: ((s: GameEmbedStatus) => void) | null = null;
      const launchClient = makeLaunchClient({
        onEmbedState: vi.fn<NonNullable<LaunchApi["onEmbedState"]>>((cb) => {
          emitEmbed = cb;
          return Promise.resolve(() => undefined);
        }),
        toggleMaximize: vi.fn<NonNullable<LaunchApi["toggleMaximize"]>>(() =>
          Promise.resolve({
            active: true,
            watching: false,
            instanceId: "survival",
            maximized: true,
            closing: false,
          }),
        ),
      });
      const api = makeApi({
        profiles: [profile({ ready: true })],
        selected: "survival",
        totalPlaytimeSeconds: 0,
      });

      renderHome(api, { launchClient });
      await flush();

      expect(launchClient.embedStatus).toHaveBeenCalledTimes(1);
      expect(launchClient.setStageBounds).toHaveBeenCalledWith({
        x: 0,
        y: 44,
        width: 1280,
        height: 676,
        radius: 0,
      });

      await act(async () => {
        emitEmbed?.({
          active: false,
          watching: true,
          instanceId: "survival",
          maximized: false,
          closing: false,
        });
        await Promise.resolve();
      });
      const veil = screen.getByTestId("game-stage-launching");
      expect(veil.textContent).toContain("Survival");
      expect(veil.textContent).toContain("Launching…");

      // Open a modal, then embed becomes active: the open surface is closed and chrome switches to framed.
      fireEvent.click(screen.getByRole("button", { name: "Profile: Survival. Change profile" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /Create profile/ }));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());

      await act(async () => {
        emitEmbed?.({
          active: true,
          watching: false,
          instanceId: "survival",
          maximized: false,
          closing: false,
        });
        await Promise.resolve();
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
      expect(screen.queryByTestId("game-stage-launching")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
      expect(launchClient.toggleMaximize).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("button", { name: "Restore" })).toBeTruthy();
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("shows and clears the embedReturning exit veil when an embedded game stops", async () => {
    vi.useFakeTimers();
    let emitState: ((ev: LaunchEvent) => void) | null = null;
    const launchClient = makeLaunchClient({
      embedStatus: vi.fn<NonNullable<LaunchApi["embedStatus"]>>(() =>
        Promise.resolve({
          active: true,
          watching: false,
          instanceId: "survival",
          maximized: false,
          closing: false,
        }),
      ),
      onState: vi.fn<LaunchApi["onState"]>((cb) => {
        emitState = cb;
        return Promise.resolve(() => undefined);
      }),
    });
    const api = makeApi({
      profiles: [profile({ ready: true })],
      selected: "survival",
      totalPlaytimeSeconds: 0,
    });

    renderHome(api, { launchClient });
    await flush();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();

    await act(async () => {
      emitState?.({ instanceId: "survival", state: "stopped", exit: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("game-stage-exit")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    expect(document.querySelector(".hero-return")).toBeTruthy();
    expect(document.querySelector(".dock-return")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(560);
      await Promise.resolve();
    });
    expect(screen.queryByTestId("game-stage-exit")).toBeNull();
    expect(document.querySelector(".hero-return")).toBeNull();
    expect(document.querySelector(".dock-return")).toBeNull();
    expect(document.querySelector(".hero-rise")).toBeNull();
    expect(document.querySelector(".dock-rise")).toBeNull();
  });
});

describe("total playtime under the subtitle", () => {
  it("shows the real backend total, understated", async () => {
    renderHome(
      makeApi({
        profiles: [profile()],
        selected: "survival",
        totalPlaytimeSeconds: 27 * 3600 + 42 * 60,
      }),
    );
    await flush();
    expect(screen.getByText("Played 27h 42m")).toBeTruthy();
  });

  it("is hidden gracefully for a brand-new launcher", async () => {
    renderHome(makeApi(empty));
    await flush();
    expect(screen.queryByText(/Played/)).toBeNull();
  });
});

describe("Create profile", () => {
  async function openDialog(api: ReturnType<typeof makeApi>) {
    renderHome(api);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Create a profile/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    await flush();
  }

  it("shows Name, Version and one unified loader bar, and never fetches loaders while Vanilla is selected", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    const d = within(dialog());
    expect(d.getByText("New profile")).toBeTruthy();
    expect(d.getByLabelText("Name")).toBeTruthy();
    expect(d.getByRole("radio", { name: "Vanilla" }).getAttribute("aria-checked")).toBe("true");
    expect(d.getByRole("radio", { name: "Fabric" }).getAttribute("aria-checked")).toBe("false");
    expect(api.loaderOptions).not.toHaveBeenCalled();
    // The newest official release is preselected.
    await waitFor(() =>
      expect(d.getByRole("combobox", { name: "Version" }).textContent).toContain("26.3"),
    );
  });

  it("validates the name and refuses duplicates", async () => {
    const api = makeApi({ profiles: [profile()], selected: "survival", totalPlaytimeSeconds: 0 });
    renderHome(api);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /Profile: Survival/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Create profile/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    await flush();
    const d = within(dialog());
    const create = d.getByRole<HTMLButtonElement>("button", { name: "Create" });
    expect(create.disabled).toBe(true);
    const input = d.getByLabelText("Name");
    fireEvent.change(input, { target: { value: "  survival " } });
    fireEvent.blur(input);
    expect(d.getByRole("alert").textContent).toMatch(/already have a profile/);
    expect(create.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "Creative" } });
    await waitFor(() => expect(create.disabled).toBe(false));
  });

  it("creates a Vanilla profile through the backend and selects it in the dock", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    const d = within(dialog());
    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Survival" } });
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0][0]).toEqual({
      name: "Survival",
      minecraft: "26.3",
      profile: { type: "vanilla" },
    });
    expect(api.loaderOptions).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByRole("button", { name: "Profile: Survival. Change profile" }),
    ).toBeTruthy();
  });

  it("checks compatible loaders when a loader is chosen, disables incompatible ones, and creates with recommended version", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    const d = within(dialog());
    expect(d.queryByRole("radiogroup", { name: "Which versions to list" })).toBeNull();
    expect(d.queryByRole("combobox", { name: "Loader build" })).toBeNull();

    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Modded" } });
    fireEvent.click(d.getByRole("radio", { name: "Fabric" }));
    await waitFor(() => expect(api.loaderOptions).toHaveBeenCalledWith("26.3"));

    // NeoForge has status: "none" -> disabled; Quilt has status: "unavailable" -> shows reason when clicked.
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("radio", { name: "NeoForge" }).disabled).toBe(true),
    );
    expect(d.getByRole<HTMLButtonElement>("radio", { name: "Forge" }).disabled).toBe(false);

    fireEvent.click(d.getByRole("radio", { name: "Quilt" }));
    expect(await d.findByText(/Quilt could not be checked/)).toBeTruthy();
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(true);

    fireEvent.click(d.getByRole("radio", { name: "Forge" }));
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][0]).toEqual({
      name: "Modded",
      minecraft: "26.3",
      profile: {
        type: "modded",
        loader: "forge",
        loader_version: { mode: "pinned", version: "54.1.14" },
      },
    });
    expect(
      await screen.findByRole("button", { name: "Profile: Modded. Change profile" }),
    ).toBeTruthy();
  });

  it("segmented controls work with the arrow keys", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    const d = within(dialog());
    const vanilla = d.getByRole("radio", { name: "Vanilla" });
    vanilla.focus();
    fireEvent.keyDown(vanilla, { key: "ArrowRight" });
    expect(d.getByRole("radio", { name: "Fabric" }).getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(d.getByRole("radio", { name: "Fabric" }));
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(d.getByRole("radio", { name: "Vanilla" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps a backend error on creation inline without closing the dialog", async () => {
    const api = makeApi(empty);
    api.create.mockRejectedValueOnce(
      new BackendError("duplicate", "duplicate_name", { params: { name: "X" } }),
    );
    await openDialog(api);
    const d = within(dialog());
    fireEvent.change(d.getByLabelText("Name"), { target: { value: "X" } });
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Create" }));
    expect(await d.findByText(/already exists/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("cancel closes without creating anything, and reopening starts from a fresh form", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    fireEvent.change(within(dialog()).getByLabelText("Name"), { target: { value: "Draft" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Create a profile/ }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(within(dialog()).getByLabelText<HTMLInputElement>("Name").value).toBe("");
  });

  it("validates name length limit and rejects control characters", async () => {
    const api = makeApi(empty);
    await openDialog(api);
    const d = within(dialog());
    const input = d.getByLabelText("Name");
    const create = d.getByRole<HTMLButtonElement>("button", { name: "Create" });

    fireEvent.change(input, { target: { value: "a".repeat(65) } });
    fireEvent.blur(input);
    expect(d.getByRole("alert").textContent).toBe("Keep the name under 64 characters.");
    expect(create.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Bad\u0007Name" } });
    fireEvent.blur(input);
    expect(d.getByRole("alert").textContent).toBe("The name can’t contain control characters.");
    expect(create.disabled).toBe(true);
  });

  it("recovers from a versionCatalog failure via Try again", async () => {
    const api = makeApi(empty);
    api.versionCatalog
      .mockRejectedValueOnce(new BackendError("offline", "catalog_unavailable"))
      .mockResolvedValueOnce(CATALOG);
    await openDialog(api);
    const d = within(dialog());

    expect(d.getByText("Versions unavailable")).toBeTruthy();
    expect(d.getByRole("alert").textContent).toContain(
      "Could not load the version list. Check your connection and try again.",
    );
    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Survival" } });
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(true);

    fireEvent.click(d.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(d.getByRole("combobox", { name: "Version" }).textContent).toContain("26.3"),
    );
    expect(api.versionCatalog).toHaveBeenCalledTimes(2);
    expect(d.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(false);
  });

  it("shows loaderCheckFailed and recovers via Try again when loaderOptions fails", async () => {
    const api = makeApi(empty);
    api.loaderOptions
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(OPTIONS);
    await openDialog(api);
    const d = within(dialog());

    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Modded" } });
    fireEvent.click(d.getByRole("radio", { name: "Fabric" }));

    expect(
      await d.findByText(/Could not check which loaders fit\. Check your connection\./),
    ).toBeTruthy();
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(true);

    fireEvent.click(d.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Create" }).disabled).toBe(false),
    );
    expect(api.loaderOptions).toHaveBeenCalledTimes(2);
  });

  it("locks the form and dialog while api.create is in flight", async () => {
    const api = makeApi(empty);
    let resolveCreate!: (snap: ProfilesSnapshot) => void;
    api.create.mockImplementationOnce(
      () =>
        new Promise<ProfilesSnapshot>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    await openDialog(api);
    const d = within(dialog());

    fireEvent.change(d.getByLabelText("Name"), { target: { value: "InFlight" } });
    const submitBtn = await waitFor(() => {
      const btn = d.getByRole<HTMLButtonElement>("button", { name: "Create" });
      expect(btn.disabled).toBe(false);
      return btn;
    });
    fireEvent.click(submitBtn);

    const creatingBtn = await d.findByRole<HTMLButtonElement>("button", { name: "Creating…" });
    expect(creatingBtn.disabled).toBe(true);
    expect(d.getByLabelText<HTMLInputElement>("Name").disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("radio", { name: "Vanilla" }).disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);

    fireEvent.keyDown(dialog(), { key: "Escape" });
    const form = dialog().querySelector("form");
    expect(form).toBeTruthy();
    if (form) {
      fireEvent.submit(form);
      fireEvent.submit(form);
    }
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(api.create).toHaveBeenCalledTimes(1);

    const created = profile({ id: "inflight", name: "InFlight", minecraft: "26.3" });
    await act(async () => {
      resolveCreate({ profiles: [created], selected: "inflight", totalPlaytimeSeconds: 0 });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("reveals snapshots on toggle and lets modded profiles pick a specific loader version", async () => {
    const api = makeApi(empty);
    api.loaderOptions.mockResolvedValue([
      {
        loader: "fabric",
        status: "ok",
        versions: [
          { version: "0.19.5", channel: "recommended" },
          { version: "0.19.4", channel: "stable" },
        ],
        recommended: "0.19.5",
        stale: false,
        error: null,
      },
    ]);
    await openDialog(api);
    const d = within(dialog());

    const snapBtn = d.getByRole("button", { name: "Snapshots" });
    expect(snapBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(snapBtn);
    expect(snapBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Custom Fabric" } });
    fireEvent.click(d.getByRole("radio", { name: "Fabric" }));

    const loaderCombo = await d.findByRole("combobox", { name: "Loader build" });
    expect(loaderCombo.textContent).toContain("0.19.5 (recommended)");

    fireEvent.click(loaderCombo);
    const opt = await screen.findByRole("option", { name: "0.19.4" });
    fireEvent.pointerDown(opt);
    fireEvent.click(opt);

    fireEvent.click(d.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        name: "Custom Fabric",
        minecraft: "26.3",
        profile: {
          type: "modded",
          loader: "fabric",
          loader_version: { mode: "pinned", version: "0.19.4" },
        },
      }),
    );
  });
});
