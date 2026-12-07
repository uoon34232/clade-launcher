import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { playButton, profileTrigger, text } from "./support/ui";

const rendered = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

const openCreate = async (page: Page) => {
  await profileTrigger(page).click();
  await page.getByRole("menuitem", { name: text("profile.create") }).click();
  const dialog = page.getByRole("dialog", { name: text("create.title") });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: text("create.versionShort") })).toContainText(
    "1.21.4",
  );
  return dialog;
};

test.describe("profile selector", () => {
  test("lists the profiles, marks the selected one, shows per-profile Manage icons, and ends with Create", async ({
    page,
    openApp,
  }) => {
    await openApp();
    await profileTrigger(page).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio")).toHaveCount(3);
    await expect(menu.getByRole("menuitemradio", { name: /^Survival/ })).toBeChecked();
    await expect(
      menu.getByRole("menuitemradio", { name: /^Creative Fabric 1\.21\.4/ }),
    ).not.toBeChecked();
    await expect(
      menu.getByRole("menuitem", { name: text("profile.manage", { name: "Survival" }) }),
    ).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: text("profile.create") })).toBeVisible();
  });

  test("choosing a profile selects it and updates the dock; an unprepared one offers Set up", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await profileTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /^Creative/ }).click();
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Creative" }),
    );
    await expect(playButton(page)).toHaveText(text("play.play"));
    await expect
      .poll(async () => (await backend.calls("select_profile")).map((c) => c.args))
      .toEqual([{ id: "creative" }]);

    await profileTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /^Fresh/ }).click();
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Fresh" }),
    );
    await expect(playButton(page)).toHaveText(text("play.setup"));
    await expect.poll(async () => (await backend.state()).selected).toBe("fresh");
  });

  test("reverts an optimistic profile switch if select_profile fails", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const listBefore = (await backend.calls("list_profiles")).length;
    await backend.failNext("select_profile", "not_found");
    await profileTrigger(page).click();
    await page.getByRole("menuitemradio", { name: /^Fresh/ }).click();

    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Survival" }),
    );
    await expect(playButton(page)).toHaveText(text("play.play"));
    await expect
      .poll(async () => (await backend.calls("list_profiles")).length)
      .toBe(listBefore + 1);
    await expect.poll(async () => (await backend.state()).selected).toBe("survival");
  });

  test("Escape closes the menu and focus returns to the control", async ({ page, openApp }) => {
    await openApp();
    await profileTrigger(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(profileTrigger(page)).toBeFocused();
  });

  test("can be operated from the keyboard including ArrowRight/ArrowLeft to Manage", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    await profileTrigger(page).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: /^Survival/ })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(
      menu.getByRole("menuitem", { name: text("profile.manage", { name: "Survival" }) }),
    ).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(menu.getByRole("menuitemradio", { name: /^Survival/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: /^Creative/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Creative" }),
    );
    await expect.poll(async () => (await backend.state()).selected).toBe("creative");
  });
});

test.describe("create profile", () => {
  test("needs a name, then creates a Vanilla profile for the chosen version", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    const create = dialog.getByRole("button", { name: text("create.submitShort") });

    await expect(dialog.getByRole("radio", { name: text("create.vanillaShort") })).toBeChecked();
    await expect(create).toBeDisabled();

    await dialog.getByLabel(text("create.name")).fill("Weekend");
    await expect(create).toBeEnabled();

    await dialog.getByRole("combobox", { name: text("create.versionShort") }).click();
    await page.getByRole("option", { name: /^1\.20\.1/ }).click();
    await expect(dialog.getByRole("combobox", { name: text("create.versionShort") })).toContainText(
      "1.20.1",
    );

    await create.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Weekend" }),
    );
    await expect(playButton(page)).toHaveText(text("play.setup"));
    expect((await backend.calls("create_profile")).map((c) => c.args)).toEqual([
      { request: { name: "Weekend", minecraft: "1.20.1", profile: { type: "vanilla" } } },
    ]);
  });

  test("locks the dialog while creating, trims whitespace, and surfaces backend errors without closing", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    await dialog.getByLabel(text("create.name")).fill("  Trimmed Profile  ");

    await backend.failNext("create_profile", "cannot_verify");
    await dialog.getByRole("button", { name: text("create.submitShort") }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveText(text("error.profile.cannot_verify"));
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeEnabled();

    await backend.holdNext("create_profile");
    await dialog.getByRole("button", { name: text("create.submitShort") }).click();

    const creating = dialog.getByRole("button", { name: text("create.creating") });
    await expect(creating).toBeVisible();
    await expect(creating).toBeDisabled();
    await expect(dialog.getByRole("button", { name: text("common.cancel") })).toBeDisabled();

    await page.keyboard.press("Escape");
    await rendered(page);
    await expect(dialog).toHaveAttribute("data-open", "");
    await expect(dialog).not.toHaveAttribute("data-closed", "");

    await backend.release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(profileTrigger(page)).toHaveAccessibleName(
      text("profile.trigger", { label: "Trimmed Profile" }),
    );
    expect((await backend.calls("create_profile")).map((c) => c.args)).toEqual([
      {
        request: { name: "Trimmed Profile", minecraft: "1.21.4", profile: { type: "vanilla" } },
      },
      {
        request: { name: "Trimmed Profile", minecraft: "1.21.4", profile: { type: "vanilla" } },
      },
    ]);
  });

  test("creates Modded profiles with the recommended loader version from the unified loader bar", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    await expect(dialog.getByRole("radiogroup", { name: text("create.filterLabel") })).toHaveCount(
      0,
    );
    await expect(dialog.getByRole("combobox", { name: text("create.loaderVersion") })).toHaveCount(
      0,
    );

    await dialog.getByLabel(text("create.name")).fill("With Forge");
    const loaders = dialog.getByRole("radiogroup", { name: text("create.loaderLabel") });
    await loaders.getByRole("radio", { name: "Forge", exact: true }).click();
    await expect(loaders.getByRole("radio", { name: "Forge", exact: true })).toBeChecked();

    await dialog.getByRole("button", { name: text("create.submitShort") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const [call] = await backend.calls("create_profile");
    expect((call?.args as { request: unknown }).request).toEqual({
      name: "With Forge",
      minecraft: "1.21.4",
      profile: {
        type: "modded",
        loader: "forge",
        loader_version: { mode: "pinned", version: "54.0.1" },
      },
    });
  });

  test("toggles Snapshots in the version picker and allows picking a specific loader version", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);

    const snapBtn = dialog.getByRole("button", { name: text("create.showSnapshots") });
    await expect(snapBtn).toHaveAttribute("aria-pressed", "false");
    await snapBtn.click();
    await expect(snapBtn).toHaveAttribute("aria-pressed", "true");

    await dialog.getByRole("combobox", { name: text("create.versionShort") }).click();
    await expect(page.getByRole("option", { name: /^24w50a/ })).toBeVisible();
    await page.getByRole("option", { name: /^1\.21\.4/ }).click();

    await dialog.getByLabel(text("create.name")).fill("Pinned Fabric");
    const loaders = dialog.getByRole("radiogroup", { name: text("create.loaderLabel") });
    await loaders.getByRole("radio", { name: "Fabric", exact: true }).click();

    const loaderCombo = dialog.getByRole("combobox", { name: text("create.loaderVersion") });
    await expect(loaderCombo).toContainText("0.16.9");
    await loaderCombo.click();
    await page.getByRole("option", { name: "0.16.8" }).click();

    await dialog.getByRole("button", { name: text("create.submitShort") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const [call] = await backend.calls("create_profile");
    expect((call?.args as { request: unknown }).request).toEqual({
      name: "Pinned Fabric",
      minecraft: "1.21.4",
      profile: {
        type: "modded",
        loader: "fabric",
        loader_version: { mode: "pinned", version: "0.16.8" },
      },
    });
  });

  test("disables incompatible loaders and blocks submit when a loader has no build for the chosen Minecraft version", async ({
    page,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    await dialog.getByLabel(text("create.name")).fill("Neo Test");
    const loaders = dialog.getByRole("radiogroup", { name: text("create.loaderLabel") });
    const neoforge = loaders.getByRole("radio", { name: "NeoForge", exact: true });
    await neoforge.click();
    await expect(neoforge).toBeChecked();

    await dialog.getByRole("combobox", { name: text("create.versionShort") }).click();
    await page.getByRole("option", { name: /^1\.20\.1/ }).click();
    await expect(neoforge).toBeDisabled();
    await expect(
      dialog.getByText(text("create.loaderNone", { loader: "NeoForge", minecraft: "1.20.1" })),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeDisabled();

    await loaders.getByRole("radio", { name: "Fabric", exact: true }).click();
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeEnabled();
  });

  test("handles catalog loading, catalog retry, and loader check failure with Try again", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();

    await backend.holdNext("get_version_catalog");
    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.create") }).click();
    const dialog = page.getByRole("dialog", { name: text("create.title") });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(text("create.loading"))).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeDisabled();
    await backend.release();
    await expect(dialog.getByRole("combobox", { name: text("create.versionShort") })).toContainText(
      "1.21.4",
    );
    await dialog.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await backend.failNext("get_version_catalog", "catalog_unavailable");
    await profileTrigger(page).click();
    await page.getByRole("menuitem", { name: text("profile.create") }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(text("create.unavailable"))).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText(
      text("error.catalog.catalog_unavailable"),
    );
    await dialog.getByLabel(text("create.name")).fill("After Retry");
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeDisabled();

    await dialog.getByRole("button", { name: text("common.tryAgain") }).click();
    await expect(dialog.getByRole("combobox", { name: text("create.versionShort") })).toContainText(
      "1.21.4",
    );
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeEnabled();

    await backend.failNext("get_loader_options", "network_unavailable");
    await dialog
      .getByRole("radiogroup", { name: text("create.loaderLabel") })
      .getByRole("radio", { name: "Fabric", exact: true })
      .click();
    await expect(dialog.getByText(text("create.loaderCheckFailed"))).toBeVisible();
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeDisabled();

    await dialog.getByRole("button", { name: text("common.tryAgain") }).click();
    await expect(dialog.getByRole("button", { name: text("create.submitShort") })).toBeEnabled();
  });

  test("switching back to Vanilla creates a plain profile", async ({ page, backend, openApp }) => {
    await openApp();
    const dialog = await openCreate(page);
    await dialog.getByLabel(text("create.name")).fill("Changed my mind");
    const loaders = dialog.getByRole("radiogroup", { name: text("create.loaderLabel") });
    await loaders.getByRole("radio", { name: "Fabric", exact: true }).click();
    await loaders.getByRole("radio", { name: text("create.vanillaShort") }).click();
    await dialog.getByRole("button", { name: text("create.submitShort") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const [call] = await backend.calls("create_profile");
    expect((call?.args as { request: { profile: { type: string } } }).request.profile).toEqual({
      type: "vanilla",
    });
  });

  test("asks for a name, and refuses a name that is already used or too long", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    const name = dialog.getByLabel(text("create.name"));
    const create = dialog.getByRole("button", { name: text("create.submitShort") });

    await name.focus();
    await name.blur();
    await expect(dialog.getByRole("alert")).toHaveText(text("validate.nameEmpty"));
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(create).toBeDisabled();

    await name.fill("survival");
    await expect(dialog.getByRole("alert")).toHaveText(text("validate.nameDuplicate"));
    await expect(create).toBeDisabled();

    await name.fill("a".repeat(65));
    await expect(dialog.getByRole("alert")).toHaveText(text("validate.nameLong", { max: 64 }));
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(create).toBeDisabled();

    await name.fill("Survival 2");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(create).toBeEnabled();
    expect(await backend.calls("create_profile")).toHaveLength(0);
  });

  test("Cancel and Escape close it without creating anything, and reopening starts fresh", async ({
    page,
    backend,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    await dialog.getByLabel(text("create.name")).fill("Never created");
    await dialog
      .getByRole("radiogroup", { name: text("create.loaderLabel") })
      .getByRole("radio", { name: "Fabric", exact: true })
      .click();
    await dialog.getByRole("button", { name: text("common.cancel") }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const reopened = await openCreate(page);
    await expect(reopened.getByLabel(text("create.name"))).toHaveValue("");
    await expect(reopened.getByRole("radio", { name: text("create.vanillaShort") })).toBeChecked();
    await expect(reopened.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await backend.calls("create_profile")).toHaveLength(0);
  });

  test("a stray click on the backdrop does not discard what was typed", async ({
    page,
    openApp,
  }) => {
    await openApp();
    const dialog = await openCreate(page);
    await dialog.getByLabel(text("create.name")).fill("Typed text");
    await page.mouse.click(8, 8);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(text("create.name"))).toHaveValue("Typed text");
  });
});
