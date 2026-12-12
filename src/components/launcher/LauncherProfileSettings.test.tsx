import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { BackendError } from "@/lib/ipc";
import type { LaunchApi, RunState } from "@/lib/launch/api";
import type { ProfileSummary, ProfilesApi, ProfilesSnapshot } from "@/lib/profiles/api";
import { resetUiSettings } from "@/lib/settings/uiSettings";
import { readyAccountsClient } from "@/test/testAccounts";
import { LauncherHome } from "./LauncherHome";

vi.mock("@/lib/sound/soundService", () => ({
  playSound: vi.fn(() => true),
  sound: {
    getSettings: () => ({ enabled: true, volume: 0.5 }),
    subscribe: () => () => undefined,
    setSettings: () => undefined,
  },
}));

const profile = (over: Partial<ProfileSummary> = {}): ProfileSummary => ({
  id: "survival",
  name: "Survival",
  minecraft: "1.21.4",
  kind: "vanilla",
  loader: null,
  loaderVersion: null,
  ready: true,
  playtimeSeconds: 5400,
  ...over,
});

const snap = (
  profiles: ProfileSummary[],
  over: Partial<Omit<ProfilesSnapshot, "profiles">> = {},
): ProfilesSnapshot => ({
  profiles,
  selected: profiles[0]?.id ?? null,
  totalPlaytimeSeconds: profiles.reduce((s, p) => s + p.playtimeSeconds, 0),
  unreadable: [],
  ...over,
});

function setup(
  initial: ProfilesSnapshot,
  opts: { running?: string; runState?: RunState; signedIn?: boolean } = {},
) {
  let current = initial;
  let rejectPrepare: ((e: unknown) => void) | null = null;
  const api = {
    list: vi.fn<ProfilesApi["list"]>(() => Promise.resolve(current)),
    select: vi.fn<ProfilesApi["select"]>((id) => {
      current = { ...current, selected: id };
      return Promise.resolve();
    }),
    versionCatalog: vi.fn<ProfilesApi["versionCatalog"]>(() =>
      Promise.resolve({
        entries: [
          { id: "1.21.5", kind: "release", releaseTime: "2025-03-25T10:00:00+00:00" },
          { id: "1.21.4", kind: "release", releaseTime: "2024-12-03T10:12:57+00:00" },
          { id: "1.20.1", kind: "release", releaseTime: "2023-06-12T10:00:00+00:00" },
          { id: "25w10a", kind: "snapshot", releaseTime: "2025-03-05T10:00:00+00:00" },
        ],
        latestRelease: "1.21.5",
        latestSnapshot: "25w10a",
        fetchedAt: 1_700_000_000,
        origin: "network",
        stale: false,
        networkError: null,
      }),
    ),
    loaderOptions: vi.fn<ProfilesApi["loaderOptions"]>(() =>
      Promise.resolve([
        {
          loader: "fabric",
          status: "ok",
          versions: [
            { version: "0.16.10", channel: "recommended" },
            { version: "0.16.9", channel: "stable" },
          ],
          recommended: "0.16.10",
          stale: false,
          error: null,
        },
        {
          loader: "forge",
          status: "ok",
          versions: [{ version: "54.1.0", channel: "recommended" }],
          recommended: "54.1.0",
          stale: false,
          error: null,
        },
        {
          loader: "neoforge",
          status: "ok",
          versions: [{ version: "21.4.124", channel: "recommended" }],
          recommended: "21.4.124",
          stale: false,
          error: null,
        },
        {
          loader: "quilt",
          status: "ok",
          versions: [{ version: "0.28.1", channel: "recommended" }],
          recommended: "0.28.1",
          stale: false,
          error: null,
        },
      ]),
    ),
    create: vi.fn<ProfilesApi["create"]>(() => Promise.reject(new Error("not used in this test"))),
    rename: vi.fn<ProfilesApi["rename"]>((id, name) => {
      const trimmed = name.trim();
      current = {
        ...current,
        profiles: current.profiles.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
      };
      return Promise.resolve(current);
    }),
    setVersion: vi.fn<ProfilesApi["setVersion"]>((id, minecraft, loaderVersion) => {
      const target = current.profiles.find((p) => p.id === id);
      if (!target) return Promise.reject(new BackendError("missing", "not_found"));
      const nextLoaderVersion =
        target.kind === "modded"
          ? loaderVersion?.mode === "pinned"
            ? loaderVersion.version
            : null
          : null;
      current = {
        ...current,
        profiles: current.profiles.map((p) =>
          p.id === id
            ? {
                ...p,
                minecraft,
                loaderVersion: nextLoaderVersion,
                ready: false,
              }
            : p,
        ),
      };
      return Promise.resolve(current);
    }),
    openFolder: vi.fn<ProfilesApi["openFolder"]>(() => Promise.resolve()),
    openInstancesFolder: vi.fn<ProfilesApi["openInstancesFolder"]>(() => Promise.resolve()),
    prepare: vi.fn<ProfilesApi["prepare"]>(
      () =>
        new Promise<ProfilesSnapshot>((_, reject) => {
          rejectPrepare = reject;
        }),
    ),
    cancelPrepare: vi.fn<ProfilesApi["cancelPrepare"]>(() => {
      rejectPrepare?.(new BackendError("Setup was cancelled.", "cancelled"));
      rejectPrepare = null;
      return Promise.resolve();
    }),
    remove: vi.fn<ProfilesApi["remove"]>((id) => {
      const profiles = current.profiles.filter((p) => p.id !== id);
      current = { ...current, profiles, selected: profiles[0]?.id ?? null };
      return Promise.resolve(current);
    }),
    onPrepareProgress: vi.fn<ProfilesApi["onPrepareProgress"]>(() =>
      Promise.resolve(() => undefined),
    ),
  };

  const launch = {
    launch: vi.fn<LaunchApi["launch"]>(() => Promise.resolve()),
    status: vi.fn<LaunchApi["status"]>(() =>
      Promise.resolve(
        opts.running
          ? [{ instanceId: opts.running, state: opts.runState ?? ("playing" as const) }]
          : [],
      ),
    ),
    openLogs: vi.fn<LaunchApi["openLogs"]>(() => Promise.resolve()),
    onState: vi.fn<LaunchApi["onState"]>(() => Promise.resolve(() => undefined)),
  } satisfies LaunchApi;

  const accounts = readyAccountsClient(
    opts.signedIn === false
      ? { accounts: [], active: null, capabilities: { signIn: true, skin: false, cape: false } }
      : undefined,
  );

  render(<LauncherHome api={api} accountsClient={accounts} launchClient={launch} />);
  return { api, launch, accounts };
}

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  });
};

const openMenu = async (name: RegExp = /Profile: /) => {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("menu");
};

const openProfileSettings = async (
  profileName = "Survival",
  triggerName: RegExp = /^(Profile:|Профиль:)/,
) => {
  await openMenu(triggerName);
  fireEvent.click(
    screen.getByRole("menuitem", {
      name: new RegExp(`^(Manage ${profileName}|Настроить: ${profileName})$`),
    }),
  );
  return screen.findByRole("dialog");
};

beforeEach(async () => {
  setLocale("en");
  await resetUiSettings();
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

afterEach(() => cleanup());

describe("Profile settings dialog", () => {
  it("opens from the per-profile Manage icon and shows Name, Version, Open folder, Verify files, Remove and Done", async () => {
    const modded = profile({
      id: "fabric-pack",
      name: "Fabric Pack",
      minecraft: "1.20.1",
      kind: "modded",
      loader: "fabric",
      loaderVersion: "0.16.9",
      ready: false,
    });
    setup(snap([profile(), modded]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    expect(d.getByRole("heading", { name: "Profile" })).toBeTruthy();
    expect(d.getByLabelText<HTMLInputElement>("Name").value).toBe("Survival");
    await waitFor(() =>
      expect(d.getByRole("combobox", { name: "Version" }).textContent).toContain("1.21.4"),
    );
    expect(d.getByRole("button", { name: "Open folder" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Verify files" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Done" })).toBeTruthy();

    // Removed geek controls stay absent
    expect(d.queryByText("Window size")).toBeNull();
    expect(d.queryByText("JVM arguments")).toBeNull();

    fireEvent.click(d.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Can open settings directly for a non-selected profile from the dock menu!
    const moddedDialog = await openProfileSettings("Fabric Pack");
    const md = within(moddedDialog);
    expect(md.getByLabelText<HTMLInputElement>("Name").value).toBe("Fabric Pack");
    await waitFor(() =>
      expect(md.getByRole("combobox", { name: "Version" }).textContent).toContain(
        "1.20.1 · Fabric",
      ),
    );
  });

  it("renames a profile (including case-only), validates invalid or duplicate names, and closes on Save", async () => {
    const { api } = setup(
      snap([
        profile({ id: "survival", name: "survival" }),
        profile({ id: "creative", name: "Creative" }),
      ]),
    );
    await flush();

    const dialog = await openProfileSettings("survival", /Profile: survival/);
    const d = within(dialog);
    const input = d.getByLabelText<HTMLInputElement>("Name");

    expect(input.value).toBe("survival");
    expect(d.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(d.queryByRole("button", { name: "Save" })).toBeNull();

    // Surrounding whitespace without an actual change stays clean.
    fireEvent.change(input, { target: { value: "  survival  " } });
    expect(d.getByRole("button", { name: "Done" })).toBeTruthy();

    // Empty name
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);
    expect(d.getByRole("alert").textContent).toBe("Give the profile a name.");
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);

    // Over 64 characters
    fireEvent.change(input, { target: { value: "x".repeat(65) } });
    expect(d.getByRole("alert").textContent).toBe("Keep the name under 64 characters.");
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);

    // Control characters
    fireEvent.change(input, { target: { value: "Bad\u0007Name" } });
    expect(d.getByRole("alert").textContent).toBe("The name can’t contain control characters.");
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);

    // Duplicate of another profile (case-insensitive)
    fireEvent.change(input, { target: { value: "  creative " } });
    expect(d.getByRole("alert").textContent).toBe("You already have a profile with this name.");
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);

    // Case-only rename of THIS profile is allowed!
    fireEvent.change(input, { target: { value: "Survival" } });
    expect(d.queryByRole("alert")).toBeNull();
    const saveBtn = d.getByRole<HTMLButtonElement>("button", { name: "Save" });
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("survival", "Survival"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Profile: Survival. Change profile" })).toBeTruthy();

    // Reopen and rename to a brand-new name
    const secondDialog = await openProfileSettings("Survival");
    const sd = within(secondDialog);
    fireEvent.change(sd.getByLabelText("Name"), { target: { value: "  Weekend World  " } });
    fireEvent.click(sd.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("survival", "Weekend World"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByRole("button", { name: "Profile: Weekend World. Change profile" }),
    ).toBeTruthy();
  });

  it("surfaces backend rename and setVersion errors inline without closing", async () => {
    const { api } = setup(snap([profile()]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    const input = d.getByLabelText("Name");

    api.rename.mockRejectedValueOnce(
      new BackendError("duplicate", "duplicate_name", { params: { name: "Taken" } }),
    );
    fireEvent.change(input, { target: { value: "Taken" } });
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Save" }));
    expect((await d.findByRole("alert")).textContent).toBe(
      "A profile named “Taken” already exists.",
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("changes Version for Vanilla and Modded profiles (auto-picking recommended loader) and surfaces loader issues", async () => {
    const vanillaSetup = setup(snap([profile()]));
    await flush();

    const vDialog = await openProfileSettings("Survival");
    const vd = within(vDialog);
    const combo = await vd.findByRole("combobox", { name: "Version" });
    fireEvent.click(combo);
    const opt = await screen.findByRole("option", { name: /^1\.21\.5/ });
    fireEvent.pointerDown(opt);
    fireEvent.click(opt);

    fireEvent.click(vd.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(vanillaSetup.api.setVersion).toHaveBeenCalledWith("survival", "1.21.5", null),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    cleanup();

    // Modded profile picks recommended loader version and surfaces incompatibility errors
    const modded = profile({
      id: "fabric-pack",
      name: "Fabric Pack",
      minecraft: "1.21.4",
      kind: "modded",
      loader: "fabric",
      loaderVersion: "0.16.9",
    });
    const modSetup = setup(snap([modded]));
    await flush();

    const mDialog = await openProfileSettings("Fabric Pack");
    const md = within(mDialog);
    const mCombo = await md.findByRole("combobox", { name: "Version" });

    // First test loader incompatibility ("none")
    modSetup.api.loaderOptions.mockResolvedValueOnce([
      {
        loader: "fabric",
        status: "none",
        versions: [],
        recommended: null,
        stale: false,
        error: null,
      },
    ]);
    fireEvent.click(mCombo);
    const badOpt = await screen.findByRole("option", { name: /^1\.20\.1/ });
    fireEvent.pointerDown(badOpt);
    fireEvent.click(badOpt);
    expect((await md.findByRole("alert")).textContent).toBe("Fabric has no version for 1.20.1");
    expect(md.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);

    // Then pick a compatible version -> enables Save and pins recommended 0.16.10
    fireEvent.click(mCombo);
    const goodOpt = await screen.findByRole("option", { name: /^1\.21\.5/ });
    fireEvent.pointerDown(goodOpt);
    fireEvent.click(goodOpt);
    await waitFor(() =>
      expect(md.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false),
    );
    fireEvent.click(md.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(modSetup.api.setVersion).toHaveBeenCalledWith("fabric-pack", "1.21.5", {
        mode: "pinned",
        version: "0.16.10",
      }),
    );
  });

  it("handles versionCatalog failure with Try again", async () => {
    const { api } = setup(snap([profile()]));
    api.versionCatalog.mockRejectedValueOnce(new BackendError("offline", "catalog_unavailable"));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    expect(await d.findByRole("button", { name: "Try again" })).toBeTruthy();

    fireEvent.click(d.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.versionCatalog).toHaveBeenCalledTimes(2));
    expect(await d.findByRole("combobox", { name: "Version" })).toBeTruthy();
  });

  it("opens the profile folder (surfacing open_failed), and delegates Verify files and Remove", async () => {
    const { api } = setup(snap([profile(), profile({ id: "b", name: "Beta" })]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    fireEvent.click(d.getByRole("button", { name: "Open folder" }));
    await waitFor(() => expect(api.openFolder).toHaveBeenCalledWith("survival"));

    api.openFolder.mockRejectedValueOnce(new BackendError("explorer failed", "open_failed"));
    fireEvent.click(d.getByRole("button", { name: "Open folder" }));
    expect((await d.findByRole("alert")).textContent).toBe("Windows couldn’t open that folder.");

    // Verify files delegates to PrepareDialog ({ verify: true })
    fireEvent.click(d.getByRole("button", { name: "Verify files" }));
    await waitFor(() => expect(api.prepare).toHaveBeenCalledWith("survival", { verify: true }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Remove delegates to RemoveProfileDialog
    const reopened = await openProfileSettings("Survival");
    fireEvent.click(within(reopened).getByRole("button", { name: "Remove" }));
    const confirmDialog = await screen.findByRole("dialog", {
      name: "Remove “Survival” from Clade?",
    });
    expect(confirmDialog.textContent).toContain("Nothing will be permanently deleted.");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Remove from Clade" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("survival"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("disables Verify files when signed out while keeping profile edits and Remove active", async () => {
    setup(snap([profile()]), { signedIn: false });
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Verify files" }).disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Remove" }).disabled).toBe(false);
    expect(d.getByLabelText<HTMLInputElement>("Name").disabled).toBe(false);
  });

  it("disables Verify files while the dialog has unsaved edits and re-enables it when reverted", async () => {
    const { api } = setup(snap([profile()]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    const verifyBtn = d.getByRole<HTMLButtonElement>("button", { name: "Verify files" });
    const nameInput = d.getByLabelText<HTMLInputElement>("Name");

    expect(verifyBtn.disabled).toBe(false);

    fireEvent.change(nameInput, { target: { value: "Survival Edited" } });
    expect(verifyBtn.disabled).toBe(true);
    fireEvent.click(verifyBtn);
    expect(api.prepare).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "Survival" } });
    expect(verifyBtn.disabled).toBe(false);
  });

  it("blocks backdrop close when dirty and locks Escape and actions while saving", async () => {
    const { api } = setup(snap([profile()]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);
    const input = d.getByLabelText<HTMLInputElement>("Name");

    // Dirty dialog stays open on backdrop press
    fireEvent.change(input, { target: { value: "Survival Plus" } });
    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(overlay).toBeTruthy();
    if (overlay) {
      fireEvent.pointerDown(overlay, { button: 0 });
      fireEvent.mouseDown(overlay, { button: 0 });
      fireEvent.click(overlay);
    }
    expect(screen.getByRole("dialog")).toBeTruthy();

    // Pending save locks actions and Escape
    let resolveRename!: (snap: ProfilesSnapshot) => void;
    api.rename.mockImplementationOnce(
      () =>
        new Promise<ProfilesSnapshot>((resolve) => {
          resolveRename = resolve;
        }),
    );
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Save" }));

    expect(d.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Remove" }).disabled).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();

    resolveRename(snap([profile({ name: "Survival Plus" })]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("disables edits, verification and removal while launching or playing, keeping Open folder and Done active", async () => {
    const { api } = setup(snap([profile()]), {
      running: "survival",
      runState: "launching",
    });
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);

    expect(d.getByLabelText<HTMLInputElement>("Name").disabled).toBe(true);
    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("combobox", { name: "Version" }).disabled).toBe(true),
    );
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Verify files" }).disabled).toBe(true);
    expect(d.getByRole<HTMLButtonElement>("button", { name: "Remove" }).disabled).toBe(true);

    const openFolder = d.getByRole<HTMLButtonElement>("button", { name: "Open folder" });
    expect(openFolder.disabled).toBe(false);
    fireEvent.click(openFolder);
    await waitFor(() => expect(api.openFolder).toHaveBeenCalledWith("survival"));

    const done = d.getByRole<HTMLButtonElement>("button", { name: "Done" });
    expect(done.disabled).toBe(false);
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("steps cleanly on ArrowDown when SelectTrigger receives navigation before popup rAF focus settles", async () => {
    setup(snap([profile({ minecraft: "1.21.5" })]));
    await flush();

    const dialog = await openProfileSettings("Survival");
    const d = within(dialog);

    const combo = await d.findByRole("combobox", { name: "Version" });
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
    try {
      await act(async () => {
        combo.focus();
        fireEvent.keyDown(combo, { key: "Enter" });
        fireEvent.click(combo, { detail: 0 });
        await Promise.resolve();
      });
      const listbox = screen.getByRole("listbox");
      expect(document.activeElement).toBe(combo);

      fireEvent.keyDown(combo, { key: "ArrowDown" });
      await waitFor(() => {
        const targetOption = within(listbox).getByRole("option", { name: /^1\.21\.4/ });
        expect(targetOption.hasAttribute("data-highlighted")).toBe(true);
        expect(document.activeElement).toBe(targetOption);
      });

      fireEvent.click(document.activeElement as HTMLElement, { detail: 0 });
      await waitFor(() => {
        expect(screen.queryByRole("listbox")).toBeNull();
        expect(combo.textContent).toContain("1.21.4");
      });
    } finally {
      rafSpy.mockRestore();
    }
  });
});

describe("unreadable profile folders recovery strip", () => {
  it("is hidden when unreadable is empty, and shows singular or plural wording with Open profiles folder when non-empty", async () => {
    setup(snap([profile()], { unreadable: [] }));
    await flush();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open profiles folder" })).toBeNull();
    cleanup();

    const single = setup(snap([profile()], { unreadable: ["broken-world"] }));
    await flush();
    const oneBanner = await screen.findByRole("status");
    expect(oneBanner.textContent).toContain(
      "1 profile folder couldn’t be read (broken-world). Its files were left untouched.",
    );
    single.api.openInstancesFolder.mockRejectedValueOnce(
      new BackendError("explorer failed", "open_failed"),
    );
    fireEvent.click(within(oneBanner).getByRole("button", { name: "Open profiles folder" }));
    expect((await within(oneBanner).findByRole("alert")).textContent).toBe(
      "Windows couldn’t open that folder.",
    );

    fireEvent.click(within(oneBanner).getByRole("button", { name: "Open profiles folder" }));
    await waitFor(() => expect(single.api.openInstancesFolder).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(oneBanner).queryByRole("alert")).toBeNull());
    cleanup();

    setup(snap([profile()], { unreadable: ["broken-world", "corrupt-pack"] }));
    await flush();
    expect((await screen.findByRole("status")).textContent).toContain(
      "2 profile folders couldn’t be read (broken-world, corrupt-pack). Their files were left untouched.",
    );
  });
});

describe("Profile settings and unreadable notice in Russian", () => {
  it("renders ProfileDialog, errors and the unreadable folders strip in Russian", async () => {
    setLocale("ru");
    const { api } = setup(snap([profile()], { unreadable: ["broken-world", "corrupt-pack"] }));
    await flush();

    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain(
      "Не удалось прочитать 2 папки профилей (broken-world, corrupt-pack). Файлы не затронуты.",
    );
    fireEvent.click(within(banner).getByRole("button", { name: "Открыть папку профилей" }));
    await waitFor(() => expect(api.openInstancesFolder).toHaveBeenCalledTimes(1));

    const dialog = await openProfileSettings("Survival", /Профиль: Survival/);
    const d = within(dialog);
    expect(d.getByRole("heading", { name: "Профиль" })).toBeTruthy();
    expect(d.getByLabelText("Название")).toBeTruthy();
    expect(await d.findByRole("combobox", { name: "Версия" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Открыть папку" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Проверить файлы" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Убрать" })).toBeTruthy();
    expect(d.getByRole("button", { name: "Готово" })).toBeTruthy();

    api.openFolder.mockRejectedValueOnce(new BackendError("nope", "open_failed"));
    fireEvent.click(d.getByRole("button", { name: "Открыть папку" }));
    await waitFor(() =>
      expect(
        d
          .getAllByRole("alert")
          .some((a) => a.textContent === "Не удалось открыть эту папку в Windows."),
      ).toBe(true),
    );
  });

  it("toggles snapshots, allows pinning a specific loader version, commits rename before setVersion fails, and clamps unreadable folders", async () => {
    const manyUnreadable = [
      "very-long-corrupted-instance-folder-name-exceeding-twenty-eight",
      "broken-2",
      "broken-3",
      "broken-4",
      "broken-5",
    ];
    const modded = profile({
      id: "fabric-pack",
      name: "Fabric Pack",
      minecraft: "1.21.4",
      kind: "modded",
      loader: "fabric",
      loaderVersion: "0.16.9",
    });
    const { api } = setup(snap([modded], { selected: "fabric-pack", unreadable: manyUnreadable }));
    api.versionCatalog.mockResolvedValue({
      entries: [
        { id: "1.21.4", kind: "release", releaseTime: "2024-12-03T10:12:57+00:00" },
        { id: "1.20.1", kind: "release", releaseTime: "2023-06-12T13:25:51+00:00" },
        { id: "24w50a", kind: "snapshot", releaseTime: "2024-12-11T14:00:00+00:00" },
      ],
      latestRelease: "1.21.4",
      latestSnapshot: "24w50a",
      fetchedAt: 1,
      origin: "network",
      stale: false,
      networkError: null,
    });
    api.loaderOptions.mockResolvedValue([
      {
        loader: "fabric",
        status: "ok",
        versions: [
          { version: "0.16.9", channel: "recommended" },
          { version: "0.16.8", channel: "stable" },
        ],
        recommended: "0.16.9",
        stale: false,
        error: null,
      },
    ]);
    await flush();

    // Unreadable notice clamps long names and caps at 3 + (+2)
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("…");
    expect(banner.textContent).toContain("(+2)");

    const dialog = await openProfileSettings("Fabric Pack", /Profile: Fabric Pack/);
    const d = within(dialog);

    // Loader version select appears even without changing Minecraft version
    const loaderCombo = await d.findByRole("combobox", { name: "Fabric build" });
    expect(loaderCombo.textContent).toContain("0.16.9 (recommended)");

    // Snapshots toggle switches between releases-only and all versions
    const snapToggle = d.getByRole("button", { name: "Snapshots" });
    expect(snapToggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(snapToggle);
    expect(snapToggle.getAttribute("aria-pressed")).toBe("true");

    // Rename + version change where setVersion fails: rename is already committed to parent
    api.setVersion.mockRejectedValueOnce(new BackendError("offline", "cannot_verify"));
    fireEvent.change(d.getByLabelText("Name"), { target: { value: "Renamed Fabric" } });

    const versionCombo = d.getByRole("combobox", { name: "Version" });
    fireEvent.click(versionCombo);
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByRole("option", { name: /^24w50a/ })).toBeTruthy();
    const mcOpt = within(listbox).getByRole("option", { name: /^1\.20\.1/ });
    fireEvent.pointerDown(mcOpt);
    fireEvent.click(mcOpt);

    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("fabric-pack", "Renamed Fabric"));
    await waitFor(() => expect(api.setVersion).toHaveBeenCalledTimes(1));
    // Parent dock already reflects the committed rename despite setVersion failing
    expect(
      screen.getByRole("button", { name: /Profile: Renamed Fabric/, hidden: true }),
    ).toBeTruthy();

    // Now select a custom loader version (0.16.8) and save cleanly
    const loaderTrigger = await d.findByRole("combobox", { name: "Fabric build" });
    fireEvent.click(loaderTrigger);
    const loaderOpt = await screen.findByRole("option", { name: "0.16.8" });
    fireEvent.pointerDown(loaderOpt);
    fireEvent.click(loaderOpt);

    await waitFor(() =>
      expect(d.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false),
    );
    fireEvent.click(d.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.setVersion).toHaveBeenLastCalledWith("fabric-pack", "1.20.1", {
        mode: "pinned",
        version: "0.16.8",
      }),
    );
  });
});
