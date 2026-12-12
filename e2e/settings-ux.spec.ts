import type { Locator, Page } from "@playwright/test";
import { DEFAULT_CONFIG, SURVIVAL } from "./support/fixtures";
import { expect, test } from "./support/test";
import {
  accountTrigger,
  openSettings,
  profileTrigger,
  settingsButton,
  text,
  textRu,
} from "./support/ui";

const updateStatus = (dialog: Locator) => dialog.getByRole("status");
const idleUpdateButton = (dialog: Locator, version = "0.1.0") =>
  dialog.getByRole("button", { name: text("settings.updateWithVersion", { version }) });
const idleUpdateButtonRu = (dialog: Locator, version = "0.1.0") =>
  dialog.getByRole("button", { name: textRu("settings.updateWithVersion", { version }) });

// Polled: a dialog that just opened settles after its entrance animation.
const assertDialogFits = async (dialog: Locator) => {
  await expect
    .poll(() =>
      dialog.evaluate((el) => ({
        vertical: el.scrollHeight <= el.clientHeight + 1,
        horizontal: el.scrollWidth <= el.clientWidth + 1,
      })),
    )
    .toEqual({ vertical: true, horizontal: true });
};

const dockSettled = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => {
    const el = document.querySelector(".launcher-dock-wrap");
    if (!el) return false;
    return (
      el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length === 0
    );
  });
};

const menuSettled = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-slot="dropdown-menu-content"]');
    if (!el) return false;
    return (
      el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length === 0
    );
  });
};

test.describe("minimalist settings sheet", () => {
  test("shows Language, Theme, Sounds, Memory, Folder and Update on one compact sheet and fits 960x600 in English and Russian", async ({
    page,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();
    const dialog = await openSettings(page);

    await expect(dialog.getByRole("heading", { level: 3 })).toHaveCount(0);
    await expect(dialog.getByRole("radiogroup", { name: text("settings.language") })).toBeVisible();
    await expect(dialog.getByRole("radiogroup", { name: text("settings.theme") })).toBeVisible();
    await expect(dialog.getByRole("switch", { name: text("settings.soundShort") })).toBeVisible();
    await expect(
      dialog.getByRole("switch", { name: text("settings.minimizeOnLaunch"), exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("slider", { name: text("settings.memory.slider") }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("settings.openFolder") })).toBeVisible();
    await expect(idleUpdateButton(dialog)).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("common.done") })).toBeVisible();
    await assertDialogFits(dialog);

    // Switch live to Russian and verify single-sheet layout fit at 960x600.
    await dialog.getByRole("radio", { name: "Русский" }).click();
    const ruDialog = page.getByRole("dialog", { name: textRu("settings.title") });
    await expect(ruDialog).toBeVisible();
    await expect(
      ruDialog.getByRole("radiogroup", { name: textRu("settings.theme") }),
    ).toBeVisible();
    await expect(
      ruDialog.getByRole("switch", { name: textRu("settings.soundShort") }),
    ).toBeVisible();
    await expect(
      ruDialog.getByRole("switch", { name: textRu("settings.minimizeOnLaunch"), exact: true }),
    ).toBeVisible();
    await expect(
      ruDialog.getByRole("slider", { name: textRu("settings.memory.slider") }),
    ).toBeVisible();
    await expect(
      ruDialog.getByRole("button", { name: textRu("settings.openFolder") }),
    ).toBeVisible();
    await expect(idleUpdateButtonRu(ruDialog)).toBeVisible();
    await assertDialogFits(ruDialog);
  });

  test("reverts the UI language when set_language fails", async ({ page, backend, openApp }) => {
    await openApp();
    const dialog = await openSettings(page);
    await backend.failNext("set_language", "unsupported_language");
    await dialog.getByRole("radio", { name: "Русский" }).click();

    await expect(page.getByRole("dialog", { name: text("settings.title") })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "English" })).toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Русский" })).not.toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect((await backend.state()).ui.language).toBe("en");
  });
});

test.describe("reduced motion startup policy", () => {
  test("applies Follow Windows by default from first paint", async ({ page, openApp }) => {
    await openApp();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "system");
  });

  test.describe("when saved as On", () => {
    test.use({
      backendConfig: { ui: { ...DEFAULT_CONFIG.ui, reducedMotion: "on" } },
    });

    test("is applied when the launcher starts", async ({ page, openApp }) => {
      await openApp();
      await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
    });
  });
});

test.describe("memory", () => {
  test("starts at the automatic 4 GB default on the slider and saves 256 MiB adjustments", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);

    const slider = dialog.getByRole("slider", { name: text("settings.memory.slider") });
    await expect(slider).toBeVisible();
    await expect(slider).toHaveAttribute("min", "1024");
    await expect(slider).toHaveAttribute("max", "12288");
    await expect(slider).toHaveAttribute("aria-valuetext", "4 GB");

    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "4.3 GB");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBe(4352);

    await page.keyboard.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", "12 GB");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBe(12288);

    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", "1 GB");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBe(1024);
  });

  test("a value the backend refuses is explained in words and snaps back", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);
    const slider = dialog.getByRole("slider", { name: text("settings.memory.slider") });

    await backend.failNext("set_memory", "invalid_memory", { min: 1024, max: 12288 });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("alert")).toHaveText(
      text("error.settings.invalid_memory", { min: "1 GB", max: "12 GB" }),
    );
    await expect(slider).toHaveAttribute("aria-valuetext", "4 GB");
    expect((await backend.state()).ui.memoryMb).toBeNull();

    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "4.3 GB");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBe(4352);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
});

test.describe("memory saved at a custom amount", () => {
  test.use({
    backendConfig: { ui: { ...DEFAULT_CONFIG.ui, memoryMb: 6144 } },
  });

  test("opens with the saved amount", async ({ page, openApp }) => {
    await openApp();
    const dialog = await openSettings(page);
    await expect(
      dialog.getByRole("slider", { name: text("settings.memory.slider") }),
    ).toHaveAttribute("aria-valuetext", "6 GB");
  });
});

test.describe("memory saved above what a smaller computer allows", () => {
  test.use({
    backendConfig: {
      ui: {
        ...DEFAULT_CONFIG.ui,
        memoryMb: 16384,
        memory: { min: 1024, max: 6144, auto: 4096, total: 8192 },
      },
    },
  });

  test("clamps the displayed slider value and label to this computer's safe range", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);
    const slider = dialog.getByRole("slider", { name: text("settings.memory.slider") });
    await expect(slider).toHaveAttribute("aria-valuetext", "6 GB");
    await expect(dialog.getByText("6 GB", { exact: true })).toBeVisible();
    // Portable-stick invariant: clamping on display must never overwrite the saved setting.
    expect((await backend.state()).ui.memoryMb).toBe(16384);
  });
});

test.describe("folder and version", () => {
  test("Folder asks the backend to open Clade's folder and reports open_failed", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);
    await dialog.getByRole("button", { name: text("settings.openFolder") }).click();
    await expect
      .poll(async () => (await backend.calls("open_clade_folder")).map((c) => c.args))
      .toEqual([{}]);
    await expect(dialog.getByRole("alert")).toHaveCount(0);

    await backend.failNext("open_clade_folder", "open_failed");
    await dialog.getByRole("button", { name: text("settings.openFolder") }).click();
    await expect(dialog.getByRole("alert")).toHaveText(text("error.settings.open_failed"));
  });

  test.describe("with another backend version", () => {
    test.use({ backendConfig: { ui: { ...DEFAULT_CONFIG.ui, version: "9.8.7" } } });

    test("takes the version from the backend, not from the page", async ({ page, openApp }) => {
      await openApp();
      const dialog = await openSettings(page);
      await expect(idleUpdateButton(dialog, "9.8.7")).toBeVisible();
      await expect(idleUpdateButton(dialog, "0.1.0")).toHaveCount(0);
    });
  });
});

test.describe("settings persistence", () => {
  test("every change goes to the backend and none to browser storage", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openSettings(page);

    await dialog.getByRole("switch", { name: text("settings.soundShort") }).click();
    await dialog
      .getByRole("radiogroup", { name: text("settings.theme") })
      .getByRole("radio", { name: text("settings.theme.dark") })
      .click();
    const slider = dialog.getByRole("slider", { name: text("settings.memory.slider") });
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await backend.state()).ui.memoryMb).toBe(4352);
    await dialog.getByRole("switch", { name: text("settings.minimizeOnLaunch") }).click();
    await expect.poll(async () => (await backend.state()).ui.onLaunch).toBe("keep_open");
    await dialog.getByRole("radio", { name: "Русский" }).click();
    await expect.poll(async () => (await backend.state()).ui.language).toBe("ru");
    await expect(
      dialog.getByRole("switch", { name: textRu("settings.minimizeOnLaunch") }),
    ).not.toBeChecked();

    const commands = (await backend.calls()).map((c) => c.cmd);
    for (const sent of [
      "set_sound_settings",
      "set_theme",
      "set_memory",
      "set_behavior",
      "set_language",
    ]) {
      expect(commands, sent).toContain(sent);
    }
    const stored = await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      cookies: document.cookie,
    }));
    expect(stored).toEqual({ local: 0, session: 0, databases: 0, cookies: "" });
  });
});

test.describe("glass material and transparency runtime", () => {
  const html = (page: Page) => page.locator("html");

  test("reacts dynamically to live glass-status-changed events including non-live fallback", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await expect(html(page)).toHaveAttribute("data-glass", "on");
    await expect(html(page)).toHaveAttribute("data-glass-live", "true");
    const on = await page.evaluate(() => ({
      dockFilter: getComputedStyle(document.querySelector("nav")!).backdropFilter,
      pageBase: getComputedStyle(document.querySelector(".page-base")!).backgroundColor,
    }));
    expect(on.dockFilter).toBe("none");
    expect(on.pageBase).toMatch(/^rgba\(243, 237, 227, 0\.\d+\)$/);

    await openSettings(page);

    await backend.emit("glass-status-changed", { active: true, live: false });
    await expect(html(page)).toHaveAttribute("data-glass", "on");
    await expect(html(page)).toHaveAttribute("data-glass-live", "false");
    await expect
      .poll(() =>
        page.evaluate(() => ({
          pageBase: getComputedStyle(document.querySelector(".page-base")!).backgroundColor,
          overlayFilter: getComputedStyle(document.querySelector('[data-slot="dialog-overlay"]')!)
            .backdropFilter,
          modalBg: getComputedStyle(document.querySelector('[data-slot="dialog-content"]')!)
            .backgroundColor,
        })),
      )
      .toEqual({
        pageBase: "rgba(243, 237, 227, 0.94)",
        overlayFilter: "none",
        modalBg: "rgba(246, 240, 230, 0.96)",
      });

    await backend.emit("glass-status-changed", { active: false, live: false });
    await expect(html(page)).toHaveAttribute("data-glass", "off");
    await expect(html(page)).not.toHaveAttribute("data-glass-live", /.*/);
    await expect
      .poll(() =>
        page.evaluate(
          () => getComputedStyle(document.querySelector(".page-base")!).backgroundColor,
        ),
      )
      .toBe("rgb(243, 237, 227)");

    await backend.emit("glass-status-changed", { active: true, live: true });
    await expect(html(page)).toHaveAttribute("data-glass", "on");
    await expect(html(page)).toHaveAttribute("data-glass-live", "true");
  });

  test.describe("when Windows has transparency off", () => {
    test.use({
      backendConfig: {
        windows: { transparencyEffects: false, highContrast: false },
      },
    });

    test("Follow Windows starts opaque", async ({ page, openApp }) => {
      await openApp();
      await expect(page.locator("html")).toHaveAttribute("data-glass", "off");
    });
  });

  test.describe("with Windows High Contrast", () => {
    test.use({
      backendConfig: {
        windows: { transparencyEffects: true, highContrast: true },
      },
    });

    test("stays opaque", async ({ page, openApp }) => {
      await openApp();
      await expect(page.locator("html")).toHaveAttribute("data-glass", "off");
    });
  });
});

test.describe("the account and profile menu material", () => {
  const menuStyle = (page: Page) =>
    page.evaluate(() => {
      const m = getComputedStyle(document.querySelector('[data-slot="dropdown-menu-content"]')!);
      return { bg: m.backgroundColor, filter: m.backdropFilter };
    });

  test("is translucent smoked glass with glass on, with no CSS blur, and fully opaque graphite when off", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await accountTrigger(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    const on = await menuStyle(page);
    expect(on.bg).toMatch(/^rgba\(43, 38, 34, 0\.\d+\)$/);
    expect(on.filter).toBe("none");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await backend.emit("glass-status-changed", { active: false, live: false });
    await expect(page.locator("html")).toHaveAttribute("data-glass", "off");
    await accountTrigger(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect.poll(() => menuStyle(page)).toEqual({ bg: "rgb(47, 42, 38)", filter: "none" });
  });

  test("the profile menu uses the same material", async ({ page, backend, openApp }) => {
    await openApp();
    const trigger = profileTrigger(page);
    await trigger.click();
    await expect(page.getByRole("menu")).toBeVisible();
    const on = await menuStyle(page);
    expect(on.bg).toMatch(/^rgba\(43, 38, 34, 0\.\d+\)$/);
    expect(on.filter).toBe("none");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await backend.emit("glass-status-changed", { active: false, live: false });
    await expect(page.locator("html")).toHaveAttribute("data-glass", "off");
    await trigger.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect.poll(() => menuStyle(page)).toEqual({ bg: "rgb(47, 42, 38)", filter: "none" });
  });
});

test.describe("dock menus keep their rectangle", () => {
  const box = async (page: Page) => {
    const b = await page.locator('[data-slot="dropdown-menu-content"]').boundingBox();
    if (!b) throw new Error("the menu is not open");
    return b;
  };
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;

  for (const [name, getTrigger] of [
    ["Account", accountTrigger],
    ["Profile", profileTrigger],
  ] as const) {
    test(`the ${name} menu does not move or resize while the pointer moves over it`, async ({
      page,
      openApp,
    }) => {
      await openApp();
      await dockSettled(page);
      const trigger = getTrigger(page);
      await trigger.hover();
      await trigger.click();
      await expect(page.getByRole("menu")).toBeVisible();
      await menuSettled(page);
      const opened = await box(page);

      const items = page.locator('[data-slot="dropdown-menu-content"] [role^="menuitem"]');
      const targets = [items.first(), items.last(), items.first(), items.last()];
      for (const t of targets) {
        await t.hover();
        await menuSettled(page);
        const now = await box(page);
        for (const k of ["x", "y", "width", "height"] as const)
          expect(near(now[k], opened[k]), name + " " + k + ": " + opened[k] + " -> " + now[k]).toBe(
            true,
          );
      }
      await page.mouse.move(opened.x + 3, opened.y + 3);
      await menuSettled(page);
      const edge = await box(page);
      for (const k of ["x", "y", "width", "height"] as const)
        expect(near(edge[k], opened[k]), name + " " + k + " at the edge").toBe(true);
    });
  }
});

test.describe("the profile menu with many profiles", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({
    ...SURVIVAL,
    id: "world-" + String(i),
    name: "World " + String(i),
  }));
  test.use({ backendConfig: { profiles: many, selected: "world-0" } });

  test("scrolls only the list, and keeps Create profile fully visible", async ({
    page,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();
    await dockSettled(page);
    await profileTrigger(page).click();
    const menu = page.locator('[data-slot="dropdown-menu-content"]');
    await expect(menu).toBeVisible();
    await menuSettled(page);
    const m = await menu.boundingBox();
    if (!m) throw new Error("no menu");
    expect(m.y).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height).toBeLessThanOrEqual(600);

    const list = menu.locator(".menu-scroll");
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await menu.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);

    const createItem = menu.getByRole("menuitem", { name: text("profile.create") });
    await expect(createItem).toBeVisible();
    const b = await createItem.boundingBox();
    if (!b) throw new Error("no item");
    expect(b.y).toBeGreaterThanOrEqual(m.y - 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(m.y + m.height + 0.5);

    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const last = menu.getByRole("menuitemradio", { name: /World 7/ });
    const lb = await last.boundingBox();
    const lm = await list.boundingBox();
    if (!lb || !lm) throw new Error("no boxes");
    expect(lb.y + lb.height).toBeLessThanOrEqual(lm.y + lm.height + 0.5);
  });
});

test.describe("manual update check", () => {
  test("never checks automatically, reports Up to date on click, and fits 960x600", async ({
    page,
    backend,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();
    const dialog = await openSettings(page);

    expect(await backend.calls("check_for_updates")).toHaveLength(0);
    await idleUpdateButton(dialog).click();
    await expect(
      dialog.getByRole("button", { name: text("settings.updatesUpToDate") }),
    ).toBeVisible();
    expect(await backend.calls("check_for_updates")).toHaveLength(1);
    await assertDialogFits(dialog);
  });

  test.describe("when a newer release exists", () => {
    test.use({
      backendConfig: {
        ...DEFAULT_CONFIG,
        latestRelease: "v0.2.0",
      },
    });

    test("handles offline errors, shows available version in EN and RU at 960x600, and opens the release", async ({
      page,
      backend,
      openApp,
    }) => {
      await page.setViewportSize({ width: 960, height: 600 });
      await openApp();
      const dialog = await openSettings(page);

      await backend.failNext("check_for_updates", "offline");
      await idleUpdateButton(dialog).click();
      await expect(dialog.getByRole("alert")).toHaveText(text("error.settings.offline"));
      await assertDialogFits(dialog);

      await dialog.getByRole("radio", { name: "Русский" }).click();
      const ruDialog = page.getByRole("dialog", { name: textRu("settings.title") });
      await expect(ruDialog.getByRole("radio", { name: "Русский" })).toBeChecked();
      await expect(ruDialog.getByRole("alert")).toHaveText(textRu("error.settings.offline"));
      await assertDialogFits(ruDialog);

      await idleUpdateButtonRu(ruDialog).click();
      await expect(updateStatus(ruDialog)).toHaveText(
        textRu("settings.updateAvailable", { version: "v0.2.0" }),
      );
      await expect(
        ruDialog.getByRole("button", { name: textRu("settings.openRelease") }),
      ).toBeVisible();
      await assertDialogFits(ruDialog);

      await ruDialog.getByRole("radio", { name: "English" }).click();
      await expect(dialog.getByRole("radio", { name: "English" })).toBeChecked();
      await expect(updateStatus(dialog)).toHaveText(
        text("settings.updateAvailable", { version: "v0.2.0" }),
      );
      await assertDialogFits(dialog);

      await dialog.getByRole("button", { name: text("settings.openRelease") }).click();
      await expect
        .poll(async () => (await backend.calls("open_release_page")).map((c) => c.args))
        .toEqual([{ tag: "v0.2.0" }]);
    });

    test("shows an error and recovers when opening the release page fails", async ({
      page,
      backend,
      openApp,
    }) => {
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await expect(
        dialog.getByRole("button", { name: text("settings.openRelease") }),
      ).toBeVisible();

      await backend.failNext("open_release_page", "browser_unavailable");
      await dialog.getByRole("button", { name: text("settings.openRelease") }).click();
      await expect(dialog.getByRole("alert")).toHaveText(
        text("error.settings.browser_unavailable"),
      );
      await expect(dialog.getByRole("button", { name: text("common.done") })).toBeEnabled();

      await idleUpdateButton(dialog).click();
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toBeVisible();
    });

    test("shows indeterminate progress when total download size is unknown", async ({
      page,
      backend,
      openApp,
    }) => {
      await page.setViewportSize({ width: 960, height: 600 });
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await backend.updateProgress({
        stage: "downloading",
        version: "v0.2.0",
        bytesDone: 0,
        bytesTotal: 0,
      });

      await expect(updateStatus(dialog)).toHaveText(text("settings.updatingDownloadingUnknown"));
      const progressbar = dialog.getByRole("progressbar", {
        name: text("settings.updateProgress"),
      });
      await expect(progressbar).toBeVisible();
      await expect(progressbar).not.toHaveAttribute("aria-valuenow", /.*/);
      await expect(progressbar.locator(".indeterminate-bar")).toBeVisible();
      await assertDialogFits(dialog);

      await dialog.getByRole("button", { name: text("settings.cancelUpdate") }).click();
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toBeVisible();
    });

    test("handles install_update failures, unlocks the dialog, and recovers via retry", async ({
      page,
      backend,
      openApp,
    }) => {
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await expect(dialog.getByRole("button", { name: text("common.done") })).toBeDisabled();

      await backend.failUpdate("update_verify_failed");
      await expect(dialog.getByRole("alert")).toHaveText(
        text("error.settings.update_verify_failed"),
      );
      await expect(dialog.getByRole("button", { name: text("common.done") })).toBeEnabled();
      await idleUpdateButton(dialog).click();
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toBeVisible();

      await backend.failNext("install_update", "not_enough_space", {
        requiredBytes: 400 * 1024 * 1024,
        availableBytes: 100 * 1024 * 1024,
      });
      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await expect(dialog.getByRole("alert")).toHaveText(
        text("error.settings.not_enough_space", { required: "400 MB", available: "100 MB" }),
      );
      await expect(dialog.getByRole("button", { name: text("common.done") })).toBeEnabled();
      await idleUpdateButton(dialog).click();

      await backend.failNext("install_update", "update_game_running");
      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await expect(dialog.getByRole("alert")).toHaveText(
        text("error.settings.update_game_running"),
      );
      await expect(dialog.getByRole("button", { name: text("common.done") })).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });

    test("handles apply_staged_update failures, keeping ready state for transient blocks and erroring on verify failure", async ({
      page,
      backend,
      openApp,
    }) => {
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await backend.finishUpdate();
      const restartBtn = dialog.getByRole("button", { name: text("settings.restartToUpdate") });
      await expect(restartBtn).toBeVisible();

      for (const code of [
        "update_game_running",
        "update_prepare_running",
        "update_install_failed",
      ] as const) {
        await backend.failNext("apply_staged_update", code);
        await restartBtn.click();
        await expect(dialog.getByRole("alert")).toHaveText(text(`error.settings.${code}`));
        await expect(restartBtn).toBeVisible();
        await expect(dialog.getByRole("button", { name: text("common.done") })).toBeEnabled();
      }

      await backend.failNext("apply_staged_update", "update_verify_failed");
      await restartBtn.click();
      await expect(dialog.getByRole("alert")).toHaveText(
        text("error.settings.update_verify_failed"),
      );
      await expect(restartBtn).toHaveCount(0);
      await expect(idleUpdateButton(dialog)).toBeVisible();
      await idleUpdateButton(dialog).click();
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toBeVisible();
    });

    test("installs portable update in-app with progress, cancel, persistence, and restart handoff in EN and RU at 960x600", async ({
      page,
      backend,
      openApp,
    }) => {
      await page.setViewportSize({ width: 960, height: 600 });
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await expect(updateStatus(dialog)).toHaveText(
        text("settings.updateAvailable", { version: "v0.2.0" }),
      );
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: text("settings.openRelease") }),
      ).toBeVisible();
      await assertDialogFits(dialog);

      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await backend.updateProgress({
        stage: "downloading",
        version: "v0.2.0",
        bytesDone: 45,
        bytesTotal: 100,
      });
      await expect(updateStatus(dialog)).toHaveText(
        text("settings.updatingDownloading", { percent: 45 }),
      );
      await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "45");
      await assertDialogFits(dialog);

      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();

      await dialog.getByRole("button", { name: text("settings.cancelUpdate") }).click();
      await expect(updateStatus(dialog)).toHaveText(
        text("settings.updateAvailable", { version: "v0.2.0" }),
      );

      await dialog.getByRole("button", { name: text("settings.installUpdate") }).click();
      await backend.updateProgress({
        stage: "verifying",
        version: "v0.2.0",
        bytesDone: 100,
        bytesTotal: 100,
      });
      await expect(updateStatus(dialog)).toHaveText(text("settings.updatingVerifying"));

      await backend.updateProgress({
        stage: "extracting",
        version: "v0.2.0",
        bytesDone: 0,
        bytesTotal: 0,
      });
      await expect(updateStatus(dialog)).toHaveText(text("settings.updatingExtracting"));
      await expect(
        dialog.getByRole("button", { name: text("settings.cancelUpdate") }),
      ).toBeDisabled();

      await backend.finishUpdate();
      await expect(updateStatus(dialog)).toHaveText(text("settings.updateReady"));
      await expect(
        dialog.getByRole("button", { name: text("settings.restartToUpdate") }),
      ).toBeVisible();
      await assertDialogFits(dialog);

      await dialog.getByRole("radio", { name: "Русский" }).click();
      const ruDialog = page.getByRole("dialog", { name: textRu("settings.title") });
      await expect(ruDialog.getByRole("radio", { name: "Русский" })).toBeChecked();
      await expect(updateStatus(ruDialog)).toHaveText(textRu("settings.updateReady"));
      await expect(
        ruDialog.getByRole("button", { name: textRu("settings.restartToUpdate") }),
      ).toBeVisible();
      await assertDialogFits(ruDialog);

      await ruDialog.getByRole("button", { name: textRu("common.done") }).click();
      await expect(ruDialog).toBeHidden();

      await settingsButton(page).click();
      await expect(ruDialog).toBeVisible();
      await expect(updateStatus(ruDialog)).toHaveText(textRu("settings.updateReady"));
      expect(await backend.calls("check_for_updates")).toHaveLength(1);

      await ruDialog.getByRole("button", { name: textRu("settings.restartToUpdate") }).click();
      await expect(updateStatus(ruDialog)).toHaveText(textRu("settings.updatingRestarting"));
      expect(await backend.calls("apply_staged_update")).toHaveLength(1);
    });
  });

  test.describe("when a newer release has no portable package", () => {
    test.use({
      backendConfig: {
        ...DEFAULT_CONFIG,
        latestRelease: "v0.2.0",
        latestReleaseInstallable: false,
      },
    });

    test("hides the Update button and leaves only Open release at 960x600", async ({
      page,
      backend,
      openApp,
    }) => {
      await page.setViewportSize({ width: 960, height: 600 });
      await openApp();
      const dialog = await openSettings(page);

      await idleUpdateButton(dialog).click();
      await expect(updateStatus(dialog)).toHaveText(
        text("settings.updateAvailable", { version: "v0.2.0" }),
      );
      await expect(
        dialog.getByRole("button", { name: text("settings.installUpdate") }),
      ).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: text("settings.openRelease") }),
      ).toBeVisible();
      await assertDialogFits(dialog);

      await dialog.getByRole("button", { name: text("settings.openRelease") }).click();
      await expect
        .poll(async () => (await backend.calls("open_release_page")).map((c) => c.args))
        .toEqual([{ tag: "v0.2.0" }]);
    });
  });
});

test.describe("colour theme (Graphite Paper dark)", () => {
  test("switches live across EN and RU, follows Windows unless overridden, and fits 960x600", async ({
    page,
    backend,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await page.emulateMedia({ colorScheme: "light" });
    await openApp();

    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "light");
    await expect(html).toHaveAttribute("data-theme-mode", "system");

    const dialog = await openSettings(page);
    await assertDialogFits(dialog);
    const group = dialog.getByRole("radiogroup", { name: text("settings.theme") });
    await expect(group.getByRole("radio", { name: text("settings.theme.auto") })).toBeChecked();

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html).toHaveAttribute("data-theme", "dark");

    await group.getByRole("radio", { name: text("settings.theme.light") }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    await expect(html).toHaveAttribute("data-theme-mode", "light");
    await expect.poll(async () => (await backend.state()).ui.theme).toBe("light");

    await page.emulateMedia({ colorScheme: "light" });
    await group.getByRole("radio", { name: text("settings.theme.dark") }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(html).toHaveAttribute("data-theme-mode", "dark");
    await expect
      .poll(() =>
        page.evaluate(() => ({
          page: getComputedStyle(document.querySelector(".page-base")!).backgroundColor,
          modal: getComputedStyle(document.querySelector(".glass-modal")!).backgroundColor,
        })),
      )
      .toEqual({
        page: "rgba(28, 25, 23, 0.78)",
        modal: "rgba(36, 32, 28, 0.94)",
      });

    await dialog.getByRole("radio", { name: "Русский" }).click();
    const ruDialog = page.getByRole("dialog", { name: textRu("settings.title") });
    const ruGroup = ruDialog.getByRole("radiogroup", { name: textRu("settings.theme") });
    await expect(ruGroup.getByRole("radio", { name: textRu("settings.theme.dark") })).toBeChecked();
    await assertDialogFits(ruDialog);

    await backend.emit("glass-status-changed", { active: false, live: false });
    await expect(html).toHaveAttribute("data-glass", "off");
    await expect
      .poll(() =>
        page.evaluate(() => ({
          page: getComputedStyle(document.querySelector(".page-base")!).backgroundColor,
          modal: getComputedStyle(document.querySelector(".glass-modal")!).backgroundColor,
        })),
      )
      .toEqual({
        page: "rgb(28, 25, 23)",
        modal: "rgb(36, 32, 28)",
      });
  });

  test.describe("dark theme saved at startup", () => {
    test.use({
      backendConfig: {
        ui: { ...DEFAULT_CONFIG.ui, theme: "dark" },
      },
    });

    test("renders Graphite Paper from first paint and keeps dock menus crisp", async ({
      page,
      openApp,
    }) => {
      await openApp();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme-mode", "dark");
      await accountTrigger(page).click();
      await expect(page.getByRole("menu")).toBeVisible();
      const menuBg = await page.evaluate(
        () =>
          getComputedStyle(document.querySelector('[data-slot="dropdown-menu-content"]')!)
            .backgroundColor,
      );
      expect(menuBg).toMatch(/^rgba?\(44, 39, 34/);
    });
  });
});
