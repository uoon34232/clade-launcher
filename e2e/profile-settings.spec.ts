import type { Locator, Page } from "@playwright/test";
import { renderMessage } from "@/lib/i18n/core";
import { en, ru } from "@/locales";
import { CREATIVE, DEFAULT_CONFIG, LOADERS, SURVIVAL } from "./support/fixtures";
import { expect, test } from "./support/test";
import { dock, openSettings, playButton, profileTrigger, text, textRu } from "./support/ui";

async function openProfileSettings(page: Page, name = SURVIVAL.name): Promise<Locator> {
  await profileTrigger(page).click();
  await page.getByRole("menuitem", { name: text("profile.manage", { name }) }).click();
  const dialog = page.getByRole("dialog", { name: text("profileModal.details") });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("profile settings", () => {
  test("fits 960x600 in English and Russian with Version listbox inside the viewport", async ({
    page,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();

    const assertFits = async (d: Locator) => {
      const box = await d.boundingBox();
      expect(box).not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(960);
        expect(box.y + box.height).toBeLessThanOrEqual(600);
      }
      expect(
        await d.evaluate((el) => ({
          vertical: el.scrollHeight <= el.clientHeight + 1,
          horizontal: el.scrollWidth <= el.clientWidth + 1,
        })),
      ).toEqual({ vertical: true, horizontal: true });
    };

    const assertSelectListboxInViewport = async (trigger: Locator) => {
      await trigger.click();
      const listbox = page.getByRole("listbox");
      await expect(listbox).toBeVisible();
      const lbox = await listbox.boundingBox();
      expect(lbox).not.toBeNull();
      if (lbox) {
        expect(lbox.x).toBeGreaterThanOrEqual(0);
        expect(lbox.x + lbox.width).toBeLessThanOrEqual(960);
        expect(lbox.y).toBeGreaterThanOrEqual(0);
        expect(lbox.y + lbox.height).toBeLessThanOrEqual(600);
      }
      const truncated = await listbox
        .locator("[data-version-id]")
        .evaluateAll((els) => els.some((el) => el.scrollWidth > el.clientWidth));
      expect(truncated).toBe(false);
      await page.keyboard.press("Escape");
      await expect(listbox).toHaveCount(0);
    };

    const dialog = await openProfileSettings(page, SURVIVAL.name);
    await expect(dialog.getByLabel(text("create.name"))).toHaveValue(SURVIVAL.name);
    const enVersion = dialog.getByRole("combobox", { name: text("profileModal.version") });
    await expect(enVersion).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: text("profileModal.openFolder") }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("profile.verify") })).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: text("profileModal.removeShort") }),
    ).toBeVisible();
    await assertFits(dialog);
    await assertSelectListboxInViewport(enVersion);
    await dialog.getByRole("button", { name: text("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const settings = await openSettings(page);
    await settings.getByRole("radio", { name: "Русский" }).click();
    await page.getByRole("button", { name: textRu("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page
      .getByRole("menuitem", { name: textRu("profile.manage", { name: CREATIVE.name }) })
      .click();
    const ruDialog = page.getByRole("dialog", { name: textRu("profileModal.details") });
    await expect(ruDialog).toBeVisible();
    const ruVersion = ruDialog.getByRole("combobox", { name: textRu("profileModal.version") });
    await expect(ruVersion).toContainText("1.21.4 · Fabric");
    await assertFits(ruDialog);
    await assertSelectListboxInViewport(ruVersion);
  });

  test("validates Name, supports case-only and full renames, and reports backend duplicate_name", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await expect(page.getByRole("status")).toHaveCount(0);

    const dialog = await openProfileSettings(page, SURVIVAL.name);
    const name = dialog.getByLabel(text("create.name"));
    await expect(name).toHaveValue(SURVIVAL.name);
    await expect(dialog.getByRole("button", { name: text("common.done") })).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("profileModal.save") })).toHaveCount(0);

    // Duplicate of another profile is refused inline before calling the backend.
    await name.fill(CREATIVE.name);
    await expect(dialog.getByRole("alert")).toHaveText(text("validate.nameDuplicate"));
    const save = dialog.getByRole("button", { name: text("profileModal.save") });
    await expect(save).toBeDisabled();
    expect(await backend.calls("rename_profile")).toHaveLength(0);

    // Case-only rename of own profile is allowed and closes on Save.
    await name.fill("survival");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(async () => (await backend.calls("rename_profile")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id, name: "survival" }]);
    expect((await backend.state()).profiles[0]?.name).toBe("survival");

    // Full rename updates dock trigger immediately.
    const second = await openProfileSettings(page, "survival");
    await second.getByLabel(text("create.name")).fill("Weekend World");
    await second.getByRole("button", { name: text("profileModal.save") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Weekend World" }),
    );

    // Backend duplicate_name refusal keeps the dialog open and explains why.
    const third = await openProfileSettings(page, "Weekend World");
    await backend.failNext("rename_profile", "duplicate_name", { name: CREATIVE.name });
    await third.getByLabel(text("create.name")).fill("Taken Name");
    await third.getByRole("button", { name: text("profileModal.save") }).click();
    await expect(third.getByRole("alert")).toHaveText(
      text("error.profile.duplicate_name", { name: CREATIVE.name }),
    );

    await third.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Weekend World" }),
    );
  });

  test("opens the profile folder, and hands off Verify files and Remove", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();

    const dialog = await openProfileSettings(page, SURVIVAL.name);
    const openFolderBtn = dialog.getByRole("button", { name: text("profileModal.openFolder") });
    await openFolderBtn.click();
    await expect
      .poll(async () => (await backend.calls("open_profile_folder")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id }]);

    await backend.failNext("open_profile_folder", "open_failed");
    await openFolderBtn.click();
    await expect(dialog.getByRole("alert")).toHaveText(text("error.profile.open_failed"));

    // Verify files handoff
    await dialog.getByRole("button", { name: text("profile.verify") }).click();
    await expect
      .poll(async () => (await backend.calls("prepare_profile")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id, verify: true }]);
    await backend.finishPrepare();
    const readyDialog = page.getByRole("dialog", { name: text("prepare.ready") });
    await expect(readyDialog).toBeVisible();
    await readyDialog.getByRole("button", { name: text("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Remove handoff
    const reopened = await openProfileSettings(page, SURVIVAL.name);
    await reopened.getByRole("button", { name: text("profileModal.removeShort") }).click();
    const removeDialog = page.getByRole("dialog", {
      name: text("removeProfile.title", { profile: SURVIVAL.name }),
    });
    await expect(removeDialog).toBeVisible();
    await removeDialog.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("changes Vanilla and modded Minecraft versions (auto-pinning recommended loader)", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const vanillaDialog = await openProfileSettings(page, SURVIVAL.name);
    await vanillaDialog.getByRole("combobox", { name: text("profileModal.version") }).click();
    await page.getByRole("option", { name: /^1\.21\.1/ }).click();
    await vanillaDialog.getByRole("button", { name: text("profileModal.save") }).click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(async () => (await backend.calls("set_profile_version")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id, minecraft: "1.21.1", loaderVersion: null }]);
    await expect(playButton(page)).toHaveText(text("play.setup"));

    // Switch to Creative (Fabric 1.21.4) and change to 1.20.1 -> auto-pins recommended Fabric 0.15.11.
    await profileTrigger(page).click();
    await page.getByRole("menuitemradio", { name: new RegExp(`^${CREATIVE.name}`) }).click();

    const moddedDialog = await openProfileSettings(page, CREATIVE.name);
    const moddedCombo = moddedDialog.getByRole("combobox", { name: text("profileModal.version") });
    await expect(moddedCombo).toContainText("1.21.4 · Fabric");
    await moddedCombo.click();
    await page.getByRole("option", { name: /^1\.20\.1/ }).click();
    const save = moddedDialog.getByRole("button", { name: text("profileModal.save") });
    await expect(save).toBeEnabled();
    await save.click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(async () => (await backend.calls("set_profile_version")).map((c) => c.args))
      .toEqual([
        { id: SURVIVAL.id, minecraft: "1.21.1", loaderVersion: null },
        {
          id: CREATIVE.id,
          minecraft: "1.20.1",
          loaderVersion: { mode: "pinned", version: "0.15.11" },
        },
      ]);
    await expect(playButton(page)).toHaveText(text("play.setup"));
  });

  test.describe("snapshot & loader version picker", () => {
    test.use({
      backendConfig: {
        catalog: {
          ...DEFAULT_CONFIG.catalog,
          entries: [
            ...DEFAULT_CONFIG.catalog.entries,
            { id: "26.4-snapshot-3", kind: "snapshot", releaseTime: "2026-10-27T12:00:00+00:00" },
            { id: "1.21.11", kind: "release", releaseTime: "2025-12-09T12:00:00+00:00" },
            { id: "1.21.10", kind: "release", releaseTime: "2025-10-07T12:00:00+00:00" },
            { id: "1.21.9", kind: "release", releaseTime: "2025-09-30T12:00:00+00:00" },
            { id: "1.21.8", kind: "release", releaseTime: "2025-07-17T12:00:00+00:00" },
          ],
        },
      },
    });

    test("toggles Snapshots (showing long snapshot IDs without truncation) and changes a modded profile's loader version without changing Minecraft", async ({
      page,
      backend,
      openApp,
    }) => {
      await openApp();
      await profileTrigger(page).click();
      await page.getByRole("menuitemradio", { name: new RegExp(`^${CREATIVE.name}`) }).click();

      const dialog = await openProfileSettings(page, CREATIVE.name);
      const snapBtn = dialog.getByRole("button", { name: text("create.showSnapshots") });
      await expect(snapBtn).toHaveAttribute("aria-pressed", "false");
      await snapBtn.click();
      await expect(snapBtn).toHaveAttribute("aria-pressed", "true");

      // Verify long version IDs ("26.4-snapshot-3", "1.21.11") render in full without ellipsis or date overlap
      const versionCombo = dialog.getByRole("combobox", { name: text("profileModal.version") });
      await versionCombo.click();
      const listbox = page.getByRole("listbox");
      await expect(listbox.getByRole("option", { name: /^26\.4-snapshot-3/ })).toBeVisible();
      await expect
        .poll(() =>
          listbox.locator('[role="option"]').evaluateAll((items) =>
            items.every((item) => {
              const spans = item.querySelectorAll<HTMLElement>(
                '[data-slot="select-item-text"] > span',
              );
              if (spans.length < 2) return true;
              const idBox = spans[0].getBoundingClientRect();
              const dateBox = spans[1].getBoundingClientRect();
              const datePadLeft = parseFloat(getComputedStyle(spans[1]).paddingLeft) || 0;
              return (
                item.scrollWidth <= item.clientWidth + 1 &&
                spans[0].scrollWidth <= spans[0].clientWidth + 1 &&
                dateBox.left + datePadLeft >= idBox.right + 12
              );
            }),
          ),
        )
        .toBe(true);

      // Scrolling the version list must never mount/unmount scroll-arrow bars or shift list bounds
      await expect(page.locator('[data-slot="select-scroll-up-button"]')).toHaveCount(0);
      await expect(page.locator('[data-slot="select-scroll-down-button"]')).toHaveCount(0);
      const selectList = page.locator('[data-slot="select-list"]');
      await selectList.evaluate(async (el) => {
        const popup = el.closest('[data-slot="select-content"]') ?? el;
        await Promise.all(
          popup.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})),
        );
      });
      const beforeScroll = await selectList.boundingBox();
      expect(beforeScroll).not.toBeNull();
      await selectList.evaluate((el) => {
        el.scrollTop = 48;
      });
      await expect.poll(() => selectList.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      await expect(page.locator('[data-slot="select-scroll-up-button"]')).toHaveCount(0);
      await expect(page.locator('[data-slot="select-scroll-down-button"]')).toHaveCount(0);
      const duringScroll = await selectList.boundingBox();
      expect(duringScroll).not.toBeNull();
      expect(Math.abs(duringScroll!.y - beforeScroll!.y)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(duringScroll!.height - beforeScroll!.height)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(duringScroll!.width - beforeScroll!.width)).toBeLessThanOrEqual(0.5);

      await page.keyboard.press("Escape");
      await expect(listbox).toHaveCount(0);

      const loaderCombo = dialog.getByRole("combobox", {
        name: text("profileModal.loaderVersionFor", { loader: "Fabric" }),
      });
      await expect(loaderCombo).toContainText("0.16.9");
      await loaderCombo.click();
      await page.getByRole("option", { name: "0.16.8" }).click();

      await dialog.getByRole("button", { name: text("profileModal.save") }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect
        .poll(async () => (await backend.calls("set_profile_version")).map((c) => c.args))
        .toEqual([
          {
            id: CREATIVE.id,
            minecraft: "1.21.4",
            loaderVersion: { mode: "pinned", version: "0.16.8" },
          },
        ]);
    });
  });

  test("locks edits, verification and removal while the game runs, while Open folder and Done still work", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await playButton(page).click();
    await backend.playing(SURVIVAL.id);
    await expect(playButton(page)).toHaveText(text("play.playing"));

    const dialog = await openProfileSettings(page, SURVIVAL.name);
    await expect(dialog.getByLabel(text("create.name"))).toBeDisabled();
    await expect(
      dialog.getByRole("combobox", { name: text("profileModal.version") }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button", { name: text("profile.verify") })).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: text("profileModal.removeShort") }),
    ).toBeDisabled();

    const openFolder = dialog.getByRole("button", { name: text("profileModal.openFolder") });
    await expect(openFolder).toBeEnabled();
    await openFolder.click();
    await expect
      .poll(async () => (await backend.calls("open_profile_folder")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id }]);

    const done = dialog.getByRole("button", { name: text("common.done") });
    await expect(done).toBeEnabled();
    await done.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("Version incompatibilities and error recovery", () => {
  const NEOPACK = {
    id: "neopack",
    name: "NeoPack",
    minecraft: "1.21.4",
    kind: "modded" as const,
    loader: "neoforge" as const,
    loaderVersion: "21.4.10",
    ready: true,
    playtimeSeconds: 0,
    memoryMb: null,
  };

  test.use({
    backendConfig: {
      profiles: [NEOPACK, SURVIVAL],
      selected: NEOPACK.id,
      loaders: {
        ...LOADERS,
        "1.19.4": [
          {
            loader: "neoforge",
            status: "unavailable",
            versions: [],
            recommended: null,
            stale: false,
            error: "offline",
          },
        ],
      },
    },
  });

  test("handles catalog retry, loader incompatibilities (none/unavailable/failure), and set_profile_version errors", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();

    // 1. Catalog failure -> Try again recovers version picker.
    await backend.failNext("get_version_catalog", "catalog_unavailable");
    const dialog = await openProfileSettings(page, NEOPACK.name);
    await expect(dialog.getByText("1.21.4 · NeoForge")).toBeVisible();
    await dialog.getByRole("button", { name: text("common.tryAgain") }).click();

    const mcCombo = dialog.getByRole("combobox", { name: text("profileModal.version") });
    await expect(mcCombo).toContainText("1.21.4 · NeoForge");

    // 2. status: "none" (NeoForge has no build for 1.20.1)
    await mcCombo.click();
    await page.getByRole("option", { name: /^1\.20\.1/ }).click();
    const save = dialog.getByRole("button", { name: text("profileModal.save") });
    await expect(
      dialog.getByText(text("create.loaderNone", { loader: "NeoForge", minecraft: "1.20.1" })),
    ).toBeVisible();
    await expect(save).toBeDisabled();

    // 3. status: "unavailable"
    await mcCombo.click();
    await page.getByRole("option", { name: /^1\.19\.4/ }).click();
    await expect(
      dialog.getByText(text("create.loaderUnchecked", { loader: "NeoForge" })),
    ).toBeVisible();
    await expect(save).toBeDisabled();

    // 4. get_loader_options rejection
    await backend.failNext("get_loader_options", "network_unavailable");
    await mcCombo.click();
    await page.getByRole("option", { name: /^1\.21\.1/ }).click();
    await expect(dialog.getByText(text("create.loaderCheckFailed"))).toBeVisible();
    await expect(save).toBeDisabled();

    // 5. Re-selecting 1.21.4 then 1.21.1 reloads loader options; set_profile_version error stays inline.
    await mcCombo.click();
    await page.getByRole("option", { name: /^1\.21\.4/ }).click();
    await mcCombo.click();
    await page.getByRole("option", { name: /^1\.21\.1/ }).click();
    await expect(save).toBeEnabled();

    await backend.failNext("set_profile_version", "cannot_verify_loader", {
      loader: "NeoForge",
      minecraft: "1.21.1",
    });
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveText(
      text("error.profile.cannot_verify_loader", { loader: "NeoForge", minecraft: "1.21.1" }),
    );
    await expect(mcCombo).toBeVisible();
  });
});

test.describe("unreadable profile folders recovery banner", () => {
  test.use({
    backendConfig: {
      unreadable: ["broken-world", "corrupt-pack"],
      ui: { ...DEFAULT_CONFIG.ui },
    },
  });

  test("shows a calm status strip above the dock, opens the profiles folder, localizes to Russian, and fits 960x600", async ({
    page,
    backend,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();

    const status = page.getByRole("status");
    await expect(status).toBeVisible();
    await expect(status).toContainText(
      renderMessage("en", en["profile.unreadableNotice"], {
        count: 2,
        folders: "broken-world, corrupt-pack",
      }),
    );

    const statusBox = await status.boundingBox();
    const dockBox = await dock(page).boundingBox();
    expect(statusBox).not.toBeNull();
    expect(dockBox).not.toBeNull();
    if (statusBox && dockBox) {
      expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(dockBox.y);
    }

    const pageFitsEn = await page.evaluate(() => ({
      horizontal: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      vertical: document.documentElement.scrollHeight <= document.documentElement.clientHeight,
    }));
    expect(pageFitsEn).toEqual({ horizontal: true, vertical: true });

    await status.getByRole("button", { name: text("profile.openInstancesFolder") }).click();
    await expect.poll(async () => (await backend.calls("open_instances_folder")).length).toBe(1);

    await backend.emit("ui-settings-changed", { ...DEFAULT_CONFIG.ui, language: "ru" });
    await expect(status).toContainText(
      renderMessage("ru", ru["profile.unreadableNotice"], {
        count: 2,
        folders: "broken-world, corrupt-pack",
      }),
    );
    await expect(
      status.getByRole("button", { name: textRu("profile.openInstancesFolder") }),
    ).toBeVisible();

    const pageFitsRu = await page.evaluate(() => ({
      horizontal: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      vertical: document.documentElement.scrollHeight <= document.documentElement.clientHeight,
    }));
    expect(pageFitsRu).toEqual({ horizontal: true, vertical: true });
  });
});
