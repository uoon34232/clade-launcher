import { DEFAULT_CONFIG } from "./support/fixtures";
import { expect, test } from "./support/test";
import { openSettings, settingsButton, text } from "./support/ui";

test.describe("settings", () => {
  test("shows Language, Theme, Sounds, Memory, Folder and Update on one minimalist sheet", async ({
    page,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);
    await expect(dialog).toBeVisible();

    const language = dialog.getByRole("radiogroup", { name: text("settings.language") });
    await expect(language.getByRole("radio", { name: "English" })).toBeChecked();
    await expect(language.getByRole("radio", { name: "Русский" })).not.toBeChecked();

    const theme = dialog.getByRole("radiogroup", { name: text("settings.theme") });
    await expect(theme.getByRole("radio", { name: text("settings.theme.auto") })).toBeChecked();

    await expect(dialog.getByRole("switch", { name: text("settings.soundShort") })).toBeChecked();
    const memory = dialog.getByRole("slider", { name: text("settings.memory.slider") });
    await expect(memory).toBeEnabled();
    await expect(memory).toHaveAttribute("aria-valuetext", "4 GB");

    await expect(dialog.getByRole("button", { name: text("settings.openFolder") })).toBeVisible();
    await expect(
      dialog.getByRole("button", {
        name: text("settings.updateWithVersion", { version: "0.1.0" }),
      }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("common.done") })).toBeVisible();
  });

  test("turning Sounds off and on is saved through the backend", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await openSettings(page);
    const sound = page.getByRole("switch", { name: text("settings.soundShort") });

    await sound.click();
    await expect(sound).not.toBeChecked();
    await expect.poll(async () => (await backend.state()).ui.soundEnabled).toBe(false);

    await sound.click();
    await expect(sound).toBeChecked();
    await expect.poll(async () => (await backend.state()).ui.soundEnabled).toBe(true);
  });

  test("saves minimize on launch across dialog opens and keeps the last saved value on failure", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);
    const minimize = dialog.getByRole("switch", { name: text("settings.minimizeOnLaunch") });
    await expect(minimize).toBeChecked();
    await minimize.press("Space");
    await expect(minimize).not.toBeChecked();
    await expect.poll(async () => (await backend.state()).ui.onLaunch).toBe("keep_open");

    await dialog.getByRole("button", { name: text("common.done") }).click();
    await expect(dialog).toHaveCount(0);
    await openSettings(page);
    await expect(minimize).not.toBeChecked();

    await backend.failNext("set_behavior", "unsupported_value");
    await minimize.click();
    await expect(dialog.getByRole("alert")).toHaveText(text("error.settings.unsupported_value"));
    await expect(minimize).not.toBeChecked();
    expect((await backend.state()).ui.onLaunch).toBe("keep_open");

    await minimize.press("Enter");
    await expect(minimize).toBeChecked();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect.poll(async () => (await backend.state()).ui.onLaunch).toBe("minimize");
    expect((await backend.calls("set_behavior")).map((call) => call.args)).toEqual([
      { onLaunch: "keep_open" },
      { onLaunch: "minimize" },
      { onLaunch: "minimize" },
    ]);
  });

  test("rolls back Language when saving fails", async ({ page, backend, openApp }) => {
    await openApp();
    const dialog = await openSettings(page);
    const language = dialog.getByRole("radiogroup", { name: text("settings.language") });

    await backend.failNext("set_language", "storage");
    await language.getByRole("radio", { name: "Русский" }).click();

    await expect.poll(async () => (await backend.calls("set_language")).length).toBe(1);
    await expect(page.getByRole("dialog", { name: text("settings.title") })).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("common.done") })).toBeVisible();
    await expect(language.getByRole("radio", { name: "English" })).toBeChecked();
    await expect(language.getByRole("radio", { name: "Русский" })).not.toBeChecked();
    expect((await backend.state()).ui.language).toBe("en");
  });

  test("keeps sound toggling resilient when saving fails", async ({ page, backend, openApp }) => {
    await openApp();
    await openSettings(page);
    const sound = page.getByRole("switch", { name: text("settings.soundShort") });

    await backend.failNext("set_sound_settings", "storage");
    await sound.click();
    await expect(sound).not.toBeChecked();
    await expect.poll(async () => (await backend.calls("set_sound_settings")).length).toBe(1);
    expect((await backend.state()).ui.soundEnabled).toBe(true);

    await sound.click();
    await expect(sound).toBeChecked();
    await expect.poll(async () => (await backend.calls("set_sound_settings")).length).toBe(2);
    await expect.poll(async () => (await backend.state()).ui.soundEnabled).toBe(true);
  });

  test("closes with Done, Escape and backdrop click, and returns focus to the Settings button", async ({
    page,
    openApp,
  }) => {
    await openApp();
    const button = settingsButton(page);

    await button.click();
    await page.getByRole("button", { name: text("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(page.getByRole("dialog", { name: text("settings.title") })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(page.getByRole("dialog", { name: text("settings.title") })).toBeVisible();
    await page.mouse.click(8, 8);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test("changes no profile, account or playtime", async ({ page, backend, openApp }) => {
    await openApp();
    const before = await backend.state();

    await openSettings(page);
    await page.getByRole("switch", { name: text("settings.soundShort") }).click();
    await expect.poll(async () => (await backend.state()).ui.soundEnabled).toBe(false);

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const calls = await backend.calls();
    const mutating = calls
      .map((c) => c.cmd)
      .filter(
        (cmd) =>
          !/^(get_|list_|launch_status$|prepare_status$|retired_vaults_count$|vault_status$|set_last_phrase$|set_sound_settings$|set_game_stage_bounds$)/.test(
            cmd,
          ),
      );
    expect(mutating).toEqual([]);

    const after = await backend.state();
    expect(after.profiles).toEqual(before.profiles);
    expect(after.accounts).toEqual(before.accounts);
    expect(after.selected).toBe(before.selected);
    expect(after.active).toBe(before.active);
    expect(after.vault).toEqual(before.vault);
  });

  test("supports Memory Auto reset and footer ⋯ support actions within 960x600", async ({
    page,
    backend,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();
    const dialog = await openSettings(page);

    // Memory slider -> Auto pill reset
    const autoBtn = dialog.getByRole("button", { name: text("settings.memory.autoShort") });
    await expect(autoBtn).toHaveAttribute("aria-pressed", "true");
    const slider = dialog.getByRole("slider", { name: text("settings.memory.slider") });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).not.toBeNull();
    await expect(autoBtn).toHaveAttribute("aria-pressed", "false");
    await autoBtn.click();
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBeNull();
    await expect(autoBtn).toHaveAttribute("aria-pressed", "true");

    await expect(dialog.getByRole("radiogroup", { name: text("settings.gameWindow") })).toHaveCount(
      0,
    );
    const minimize = dialog.getByRole("switch", { name: text("settings.minimizeOnLaunch") });
    await minimize.click();
    await expect(minimize).not.toBeChecked();

    // Footer ⋯ support menu: square centered icon fill, fully opaque surface (no glass bleed-through),
    // within 960x600, plus Export diagnostics + Open logs + Reset settings
    await expect(page.locator("html")).toHaveAttribute("data-glass", "on");
    const moreBtn = dialog.getByRole("button", { name: text("settings.moreActions") });
    const iconGeometry = await moreBtn.evaluate((btn) => {
      const b = btn.getBoundingClientRect();
      const s = btn.querySelector("svg")!.getBoundingClientRect();
      return {
        aspectDiff: Math.abs(b.width - b.height),
        dx: Math.abs(s.left + s.width / 2 - (b.left + b.width / 2)),
        dy: Math.abs(s.top + s.height / 2 - (b.top + b.height / 2)),
      };
    });
    expect(iconGeometry.aspectDiff).toBeLessThanOrEqual(0.5);
    expect(iconGeometry.dx).toBeLessThanOrEqual(0.5);
    expect(iconGeometry.dy).toBeLessThanOrEqual(0.5);

    await moreBtn.click();
    const menuPopup = page.locator('[data-slot="dropdown-menu-content"]');
    await expect(menuPopup).toBeVisible();
    const popupMetrics = await menuPopup.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        bg: getComputedStyle(el).backgroundColor,
        bottom: rect.bottom,
        right: rect.right,
        overflowX: el.scrollWidth > el.clientWidth,
      };
    });
    expect(popupMetrics.bg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(popupMetrics.bottom).toBeLessThanOrEqual(600);
    expect(popupMetrics.right).toBeLessThanOrEqual(960);
    expect(popupMetrics.overflowX).toBe(false);

    await page.getByRole("menuitem", { name: text("settings.exportDiagnostics") }).click();
    await expect(dialog.getByRole("status")).toContainText("Clade-Diagnostics-");
    await dialog.getByRole("button", { name: text("settings.openLogs") }).click();
    await expect.poll(async () => (await backend.calls("open_logs_folder")).length).toBe(1);

    await dialog.getByRole("button", { name: text("settings.moreActions") }).click();
    await page.getByRole("menuitem", { name: text("settings.resetSettings") }).click();
    await dialog.getByRole("button", { name: text("settings.resetDo") }).click();
    await expect.poll(async () => (await backend.calls("reset_settings")).length).toBe(1);
    await expect(minimize).toBeChecked();
    expect((await backend.state()).ui.onLaunch).toBe("minimize");
  });
});

test.describe("settings with non-default sound preferences", () => {
  test.use({
    backendConfig: {
      ui: { ...DEFAULT_CONFIG.ui, soundEnabled: false, soundVolume: 0.25 },
    },
  });

  test("hydrates initial sound state on open", async ({ page, openApp }) => {
    await openApp();
    const dialog = await openSettings(page);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("switch", { name: text("settings.soundShort") }),
    ).not.toBeChecked();
  });
});
