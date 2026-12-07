import type { Page } from "@playwright/test";
import { CREATIVE, DEFAULT_CONFIG, FRESH, SURVIVAL } from "./support/fixtures";
import { expect, test } from "./support/test";
import { openSettings, playButton, profileTrigger, text, textRu } from "./support/ui";

async function openRemoveDialog(page: Page, profileName: string, ru = false) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await profileTrigger(page).click();
  await page
    .getByRole("menuitem", {
      name: (ru ? textRu : text)("profile.manage", { name: profileName }),
    })
    .click();
  const profileDialog = page.getByRole("dialog");
  await expect(profileDialog).toBeVisible();
  await profileDialog
    .getByRole("button", { name: (ru ? textRu : text)("profileModal.removeShort") })
    .click();
  const removeDialog = page.getByRole("dialog", {
    name: (ru ? textRu : text)("removeProfile.title", { profile: profileName }),
  });
  await expect(removeDialog).toBeVisible();
  return removeDialog;
}

test.describe("Remove from Clade", () => {
  test("asks first, keeps the files (says so), enforces focus/Escape/backdrop, and removes only the selected profile", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await profileTrigger(page).click();
    await expect(page.getByRole("menuitem")).toHaveCount(4); // 3 Manage items + Create profile
    await expect(page.getByRole("menuitem", { name: text("profile.create") })).toBeVisible();
    await page.keyboard.press("Escape");

    const dialog = await openRemoveDialog(page, SURVIVAL.name);
    await expect(dialog).toContainText(text("removeProfile.title", { profile: SURVIVAL.name }));
    await expect(dialog).toContainText(text("removeProfile.body"));
    await expect(dialog.getByRole("button", { name: text("common.cancel") })).toBeFocused();

    // Backdrop click does not close a confirmation dialog (`closeOnBackdrop={false}`).
    await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 8, y: 8 } });
    await expect(dialog).toBeVisible();

    // Cancel changes nothing at all.
    await dialog.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await backend.calls("remove_profile")).toHaveLength(0);

    // Escape closes the dialog without calling `remove_profile`.
    await openRemoveDialog(page, SURVIVAL.name);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await backend.calls("remove_profile")).toHaveLength(0);

    const confirmDialog = await openRemoveDialog(page, SURVIVAL.name);
    await confirmDialog.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect
      .poll(async () => (await backend.calls("remove_profile")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id }]);

    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: CREATIVE.name }),
    );
    await profileTrigger(page).click();
    await expect(page.getByRole("menuitemradio")).toHaveText([
      new RegExp(`^${CREATIVE.name}`),
      new RegExp(`^${FRESH.name}`),
    ]);
  });

  test("removing the last profile returns to the empty state", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    for (const profile of [SURVIVAL, CREATIVE, FRESH]) {
      const dialog = await openRemoveDialog(page, profile.name);
      await dialog.getByRole("button", { name: text("removeProfile.confirm") }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await expect
      .poll(async () => (await backend.calls("remove_profile")).map((c) => c.args))
      .toEqual([{ id: SURVIVAL.id }, { id: CREATIVE.id }, { id: FRESH.id }]);
    await expect(page.getByRole("button", { name: text("profile.createFirst") })).toBeVisible();
    await expect(playButton(page)).toBeVisible();
    await expect(page.getByText(text("removedProfiles.emptyNotice", { count: 3 }))).toBeVisible();
  });

  test("is worded in Russian", async ({ page, openApp }) => {
    await openApp();
    await openSettings(page);
    await page
      .getByRole("dialog", { name: text("settings.title") })
      .getByRole("radio", { name: "Русский" })
      .click();
    await page.getByRole("button", { name: textRu("common.done") }).click();
    const dialog = await openRemoveDialog(page, SURVIVAL.name, true);
    await expect(dialog).toContainText(`Убрать «${SURVIVAL.name}» из Clade?`);
    await expect(dialog).toContainText(textRu("removeProfile.body"));
  });

  test("shows localized error alerts and keeps dialogs open for remove, restore, and open-folder failures", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();

    const removeDialog = await openRemoveDialog(page, SURVIVAL.name);
    await backend.failNext("remove_profile", "remove_failed");
    await removeDialog.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(removeDialog.getByRole("alert")).toHaveText(text("error.profile.remove_failed"));
    await expect(removeDialog).toBeVisible();
    await removeDialog.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const retryDialog = await openRemoveDialog(page, SURVIVAL.name);
    for (const code of ["remove_refused", "already_running", "busy", "not_found"] as const) {
      await backend.failNext("remove_profile", code);
      await retryDialog.getByRole("button", { name: text("removeProfile.confirm") }).click();
      await expect(retryDialog.getByRole("alert")).toHaveText(text(`error.profile.${code}`));
      await expect(retryDialog).toBeVisible();
    }
    await retryDialog.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Remove Creative too so two profiles sit in Removed profiles.
    const creativeRemove = await openRemoveDialog(page, CREATIVE.name);
    await creativeRemove.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.removedMenu", { count: 2 }) }).click();
    const removedDialog = page.getByRole("dialog", { name: text("removedProfiles.title") });

    await backend.failNext("open_removed_profiles_folder", "open_failed");
    await removedDialog.getByRole("button", { name: text("removedProfiles.openFolder") }).click();
    await expect(removedDialog.getByRole("alert")).toHaveText(text("error.profile.open_failed"));
    await expect(removedDialog).toBeVisible();
    await removedDialog.getByRole("button", { name: text("removedProfiles.openFolder") }).click();
    await expect(removedDialog.getByRole("alert")).toHaveCount(0);

    for (const code of ["restore_failed", "not_found"] as const) {
      await backend.failNext("restore_profile", code);
      await removedDialog
        .getByRole("button", { name: text("removedProfiles.restore") })
        .first()
        .click();
      await expect(removedDialog.getByRole("alert")).toHaveText(text(`error.profile.${code}`));
      await expect(removedDialog).toBeVisible();
      await expect(removedDialog.getByRole("listitem")).toHaveCount(2);
    }

    await removedDialog
      .getByRole("button", { name: text("removedProfiles.restore") })
      .first()
      .click();
    await expect(removedDialog.getByRole("alert")).toHaveCount(0);
    await expect(removedDialog.getByRole("listitem")).toHaveCount(1);
    await removedDialog.getByRole("button", { name: text("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("locks remove and restore dialogs while the backend is busy", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();

    const removeDialog = await openRemoveDialog(page, SURVIVAL.name);
    await backend.holdNext("remove_profile");
    await removeDialog.getByRole("button", { name: text("removeProfile.confirm") }).click();

    await expect(removeDialog).toBeVisible();
    await expect(removeDialog.getByRole("button", { name: text("common.cancel") })).toBeDisabled();
    await expect(
      removeDialog.getByRole("button", { name: text("removeProfile.working") }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(removeDialog).toBeVisible();

    await backend.release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: CREATIVE.name }),
    );

    const creativeRemove = await openRemoveDialog(page, CREATIVE.name);
    await creativeRemove.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.removedMenu", { count: 2 }) }).click();
    const removedDialog = page.getByRole("dialog", { name: text("removedProfiles.title") });

    await backend.holdNext("restore_profile");
    await removedDialog
      .getByRole("button", { name: text("removedProfiles.restore") })
      .first()
      .click();

    await expect(removedDialog).toBeVisible();
    await expect(
      removedDialog.getByRole("button", { name: text("removedProfiles.restoring") }),
    ).toBeDisabled();
    await expect(
      removedDialog.getByRole("button", { name: text("removedProfiles.restore") }),
    ).toBeDisabled();
    await expect(
      removedDialog.getByRole("button", { name: text("removedProfiles.openFolder") }),
    ).toBeDisabled();
    await expect(removedDialog.getByRole("button", { name: text("common.done") })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(removedDialog).toBeVisible();

    await backend.release();
    await expect(removedDialog).toBeVisible();
    await expect(removedDialog.getByRole("listitem")).toHaveCount(1);
    await expect(
      removedDialog.getByRole("button", { name: text("removedProfiles.restore") }),
    ).toBeEnabled();
    await expect(
      removedDialog.getByRole("button", { name: text("removedProfiles.openFolder") }),
    ).toBeEnabled();
    await expect(removedDialog.getByRole("button", { name: text("common.done") })).toBeEnabled();
  });

  test("restores a removed profile (including name collision), from empty state, and in Russian at 960x600", async ({
    page,
    backend,
    openApp,
  }) => {
    await page.setViewportSize({ width: 960, height: 600 });
    await openApp();

    const r1 = await openRemoveDialog(page, SURVIVAL.name);
    await r1.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.removedMenu", { count: 1 }) }).click();
    const removedDialog = page.getByRole("dialog", { name: text("removedProfiles.title") });
    await expect(removedDialog).toContainText(SURVIVAL.name);
    const fits = await removedDialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
    expect(fits).toBe(true);

    await removedDialog.getByRole("button", { name: text("removedProfiles.openFolder") }).click();
    expect(await backend.calls("open_removed_profiles_folder")).toHaveLength(1);

    await removedDialog.getByRole("button", { name: text("removedProfiles.restore") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: SURVIVAL.name }),
    );
    // Removed profiles menu item disappears once no removed profiles remain.
    await profileTrigger(page).click();
    await expect(page.getByRole("menuitem", { name: text("profile.create") })).toBeVisible();
    await expect(page.locator('[role="menu"]:focus, [role="menu"]:focus-within')).toHaveCount(1);
    await expect(page.getByRole("menuitem", { name: /Removed profiles/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // Remove Survival again, create a new profile with the same name, then restore -> "Survival (2)".
    const r2 = await openRemoveDialog(page, SURVIVAL.name);
    await r2.getByRole("button", { name: text("removeProfile.confirm") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.create") }).click();
    const create = page.getByRole("dialog", { name: text("create.title") });
    await create.getByLabel(text("create.name")).fill(SURVIVAL.name);
    await create.getByRole("button", { name: text("create.submitShort") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.removedMenu", { count: 1 }) }).click();
    await page
      .getByRole("dialog", { name: text("removedProfiles.title") })
      .getByRole("button", { name: text("removedProfiles.restore") })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Survival (2)" }),
    );

    // Switch to Russian, remove every profile, and open Removed profiles from the empty-state notice.
    await openSettings(page);
    await page
      .getByRole("dialog", { name: text("settings.title") })
      .getByRole("radio", { name: "Русский" })
      .click();
    await page.getByRole("button", { name: textRu("common.done") }).click();

    for (const name of ["Survival (2)", CREATIVE.name, FRESH.name, SURVIVAL.name]) {
      const d = await openRemoveDialog(page, name, true);
      await d.getByRole("button", { name: textRu("removeProfile.confirm") }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }

    await expect(page.getByText(textRu("removedProfiles.emptyNotice", { count: 4 }))).toBeVisible();
    await page.getByRole("button", { name: textRu("removedProfiles.openAction") }).click();
    const ruDialog = page.getByRole("dialog", { name: textRu("removedProfiles.title") });
    await expect(ruDialog).toBeVisible();
    await expect(ruDialog.getByRole("listitem")).toHaveCount(4);
    const fitsRu = await ruDialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
    expect(fitsRu).toBe(true);
    await ruDialog
      .getByRole("button", { name: textRu("removedProfiles.restore") })
      .first()
      .click();
    await expect(ruDialog).toBeVisible();
    await expect(ruDialog.getByRole("listitem")).toHaveCount(3);
    await ruDialog.getByRole("button", { name: textRu("common.done") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("button", { name: textRu("profile.createFirst") })).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      textRu("profile.trigger", { label: SURVIVAL.name }),
    );
  });

  test.describe("when the selected profile is running", () => {
    test.use({ backendConfig: { runs: { survival: "playing" } } });

    test("disables Remove in ProfileDialog", async ({ page, openApp }) => {
      await openApp();
      await profileTrigger(page).click();
      await page
        .getByRole("menuitem", { name: text("profile.manage", { name: SURVIVAL.name }) })
        .click();
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByRole("button", { name: text("profileModal.removeShort") }),
      ).toBeDisabled();
    });
  });

  test.describe("emptyNotice singular pluralization", () => {
    test.use({ backendConfig: { profiles: [SURVIVAL], selected: SURVIVAL.id } });

    test("renders singular removedProfiles.emptyNotice in English and Russian", async ({
      page,
      openApp,
    }) => {
      await openApp();
      const d = await openRemoveDialog(page, SURVIVAL.name);
      await d.getByRole("button", { name: text("removeProfile.confirm") }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText(text("removedProfiles.emptyNotice", { count: 1 }))).toBeVisible();

      await openSettings(page);
      await page
        .getByRole("dialog", { name: text("settings.title") })
        .getByRole("radio", { name: "Русский" })
        .click();
      await page.getByRole("button", { name: textRu("common.done") }).click();
      await expect(
        page.getByText(textRu("removedProfiles.emptyNotice", { count: 1 })),
      ).toBeVisible();
    });
  });

  test.describe("emptyNotice Russian many pluralization", () => {
    test.use({
      backendConfig: {
        profiles: [],
        selected: null,
        removed: [1, 2, 3, 4, 5].map((n) => ({
          ...SURVIVAL,
          id: `removed-${n}`,
          name: `Removed ${n}`,
          folder: `removed-${n}`,
        })),
        ui: { ...DEFAULT_CONFIG.ui, language: "ru" },
      },
    });

    test("renders many form for 5 removed profiles in Russian", async ({ page, openApp }) => {
      await openApp();
      await expect(
        page.getByText(textRu("removedProfiles.emptyNotice", { count: 5 })),
      ).toBeVisible();
    });
  });
});
