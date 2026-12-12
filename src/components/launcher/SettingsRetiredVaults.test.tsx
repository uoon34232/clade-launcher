import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@/lib/i18n";
import { BackendError } from "@/lib/ipc";
import { setMotionMode } from "@/lib/motion";
import * as uiSettings from "@/lib/settings/uiSettings";
import type { SupportApi } from "@/lib/support/api";

const playSound = vi.fn<(kind: string) => boolean>(() => true);
let mockSound = { enabled: true, volume: 0.5 };
const soundListeners = new Set<(s: typeof mockSound) => void>();

vi.mock("@/lib/sound/soundService", () => ({
  playSound: (kind: string) => playSound(kind),
  sound: {
    getSettings: () => ({ ...mockSound }),
    subscribe: (cb: (s: typeof mockSound) => void) => {
      soundListeners.add(cb);
      return () => soundListeners.delete(cb);
    },
    setSettings: (patch: Partial<typeof mockSound>) => {
      mockSound = { ...mockSound, ...patch };
      soundListeners.forEach((cb) => cb({ ...mockSound }));
      return mockSound;
    },
  },
}));

import { SettingsDialog } from "./SettingsDialog";

function makeSupport(overrides: Partial<SupportApi> = {}): SupportApi {
  return {
    openCladeFolder: vi.fn(() => Promise.resolve()),
    openLogsFolder: vi.fn(() => Promise.resolve()),
    exportDiagnostics: vi.fn(() => Promise.resolve({ name: "Clade-Diagnostics-test.zip" })),
    retiredVaultsCount: vi.fn(() => Promise.resolve(0)),
    clearRetiredVaults: vi.fn(() => Promise.resolve(0)),
    checkForUpdates: vi.fn(() =>
      Promise.resolve({
        status: "up_to_date" as const,
        currentVersion: "v0.3.0",
        latestVersion: "v0.3.0",
      }),
    ),
    ...overrides,
  };
}

beforeEach(async () => {
  mockSound = { enabled: true, volume: 0.5 };
  setLocale("en");
  setMotionMode("off");
  await uiSettings.resetUiSettings();
  playSound.mockClear();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  setLocale("en");
  setMotionMode("system");
  await uiSettings.resetUiSettings();
});

describe("Minimalist SettingsDialog", () => {
  it("renders Language, Theme, Sounds, Memory (+ Auto), Folder, Update check, More actions, Cat, and Done on one sheet", async () => {
    const support = makeSupport();
    render(<SettingsDialog open onOpenChange={vi.fn()} support={support} />);
    const dialog = screen.getByRole("dialog", { name: t("settings.title") });

    expect(within(dialog).getByRole("radiogroup", { name: t("settings.language") })).toBeTruthy();
    const themeGroup = within(dialog).getByRole("radiogroup", { name: t("settings.theme") });
    expect(within(themeGroup).getByRole("radio", { name: t("settings.theme.auto") })).toBeTruthy();
    expect(within(themeGroup).getByRole("radio", { name: t("settings.theme.light") })).toBeTruthy();
    expect(within(themeGroup).getByRole("radio", { name: t("settings.theme.dark") })).toBeTruthy();

    expect(within(dialog).getByRole("switch", { name: t("settings.soundShort") })).toBeTruthy();
    expect(within(dialog).getByRole("slider", { name: t("settings.memory.slider") })).toBeTruthy();
    const autoBtn = within(dialog).getByRole("button", { name: t("settings.memory.autoShort") });
    expect(autoBtn.getAttribute("aria-pressed")).toBe("true");

    expect(within(dialog).queryByRole("radiogroup", { name: t("settings.gameWindow") })).toBeNull();
    expect(
      within(dialog)
        .getByRole("switch", { name: t("settings.minimizeOnLaunch") })
        .getAttribute("aria-checked"),
    ).toBe("true");

    expect(within(dialog).getByRole("button", { name: t("settings.openFolder") })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: t("settings.checkUpdates") })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: t("settings.moreActions") })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: t("settings.cat") })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: t("common.done") })).toBeTruthy();

    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await waitFor(() => expect(support.retiredVaultsCount).toHaveBeenCalledTimes(1));
  });

  it("saves only the launch preference in English and Russian, preserving the exit policy", async () => {
    await uiSettings.saveBehavior({ onLaunch: "keep_open", onExit: "stay_hidden" });
    const save = vi.spyOn(uiSettings, "saveBehavior");
    render(<SettingsDialog open onOpenChange={vi.fn()} support={makeSupport()} />);
    const toggle = screen.getByRole("switch", { name: "Minimize Clade when Minecraft starts" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-busy")).toBeNull());
    expect(save).toHaveBeenLastCalledWith({ onLaunch: "minimize" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(uiSettings.getUiSettings()).toMatchObject({
      onLaunch: "minimize",
      onExit: "stay_hidden",
    });

    act(() => setLocale("ru"));
    const localized = screen.getByRole("switch", {
      name: "Сворачивать Clade при запуске Minecraft",
    });
    expect(localized.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(localized);
    await waitFor(() => expect(localized.getAttribute("aria-busy")).toBeNull());
    expect(save).toHaveBeenLastCalledWith({ onLaunch: "keep_open" });
    expect(localized.getAttribute("aria-checked")).toBe("false");
    expect(uiSettings.getUiSettings()).toMatchObject({
      onLaunch: "keep_open",
      onExit: "stay_hidden",
    });
  });

  it("preserves legacy hide until a successful change and ignores duplicate launch saves", async () => {
    await uiSettings.saveBehavior({ onLaunch: "hide" });
    let resolveSave!: (result: uiSettings.SaveResult) => void;
    const pending = new Promise<uiSettings.SaveResult>((resolve) => {
      resolveSave = resolve;
    });
    const save = vi.spyOn(uiSettings, "saveBehavior").mockReturnValueOnce(pending);
    render(<SettingsDialog open onOpenChange={vi.fn()} support={makeSupport()} />);
    const toggle = screen.getByRole("switch", { name: t("settings.minimizeOnLaunch") });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(toggle);
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSave({ ok: false, error: new Error("refused") });
      await pending;
    });
    expect((await screen.findByRole("alert")).textContent).toBe(t("error.settings.unknown"));
    expect(uiSettings.getUiSettings().onLaunch).toBe("hide");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-busy")).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("saves Theme and Memory (+ Auto reset), rolls back invalid memory, and reports Folder errors in EN and RU", async () => {
    const themeSpy = vi.spyOn(uiSettings, "saveTheme");
    const memorySpy = vi.spyOn(uiSettings, "saveMemory");
    const openCladeFolder = vi
      .fn<SupportApi["openCladeFolder"]>()
      .mockRejectedValueOnce(new BackendError("explorer", "open_failed"))
      .mockResolvedValueOnce();
    const support = makeSupport({ openCladeFolder });

    render(<SettingsDialog open onOpenChange={vi.fn()} support={support} />);

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    await waitFor(() => expect(themeSpy).toHaveBeenCalledWith("dark"));

    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Memory for Minecraft" });
    const autoBtn = screen.getByRole("button", { name: "Auto" });
    expect(autoBtn.getAttribute("aria-pressed")).toBe("true");
    expect(slider.step).toBe("256");
    fireEvent.change(slider, { target: { value: "6144" } });
    expect(autoBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.pointerUp(slider);
    await waitFor(() => expect(memorySpy).toHaveBeenCalledWith(6144));

    // Clicking Auto resets memoryMb back to null
    fireEvent.click(autoBtn);
    await waitFor(() => expect(memorySpy).toHaveBeenCalledWith(null));
    expect(autoBtn.getAttribute("aria-pressed")).toBe("true");

    memorySpy.mockResolvedValueOnce({
      ok: false,
      error: new BackendError("unsafe", "invalid_memory", { params: { min: 1024, max: 12288 } }),
    });
    fireEvent.change(slider, { target: { value: "8192" } });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That amount of memory isn’t safe for this computer. Choose between 1 GB and 12 GB.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Open Clade folder" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Windows couldn’t open that folder.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Open Clade folder" }));
    await waitFor(() => expect(openCladeFolder).toHaveBeenCalledTimes(2));

    act(() => setLocale("ru"));
    expect(screen.getByRole("dialog", { name: "Настройки" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Авто" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Авто" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("radio", { name: "Внутри Clade" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Звуки" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Открыть папку Clade" }).textContent).toBe("Папка");
  });

  it("handles footer ⋯ support menu: Export diagnostics + Open logs, Delete archived vaults, and Reset settings", async () => {
    const resetSpy = vi.spyOn(uiSettings, "resetUiSettings");
    const support = makeSupport({
      retiredVaultsCount: vi.fn(() => Promise.resolve(2)),
      clearRetiredVaults: vi.fn(() => Promise.resolve(2)),
    });
    mockSound = { enabled: false, volume: 0.2 };
    await uiSettings.saveTheme("dark");

    render(<SettingsDialog open onOpenChange={vi.fn()} support={support} />);
    await waitFor(() => expect(support.retiredVaultsCount).toHaveBeenCalledTimes(1));

    // 1. Export diagnostics + Open logs
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export diagnostics" }));
    await waitFor(() => expect(support.exportDiagnostics).toHaveBeenCalledTimes(1));
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Saved Clade-Diagnostics-test.zip.");
    fireEvent.click(within(status).getByRole("button", { name: "Open logs" }));
    await waitFor(() => expect(support.openLogsFolder).toHaveBeenCalledTimes(1));

    // 2. Delete archived vaults (2) with confirmation
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete archived vaults (2)" }));
    expect(
      screen.getByText(
        "Delete 2 archived vaults? Active accounts, profiles and worlds stay untouched.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(support.clearRetiredVaults).toHaveBeenCalledTimes(1));

    // Re-open menu: archived vaults item is gone now that retiredCount is 0
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Export diagnostics" });
    expect(screen.queryByRole("menuitem", { name: /archived vault/i })).toBeNull();

    // 3. Reset settings with confirmation
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset settings" }));
    expect(
      screen.getByText(
        "Reset settings to their defaults? Your profiles, worlds, accounts and playtime stay as they are.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(resetSpy).toHaveBeenCalledTimes(1));
    expect(mockSound).toEqual({ enabled: true, volume: 0.5 });
  });
});
