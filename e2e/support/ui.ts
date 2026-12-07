// Small helpers for finding the launcher's controls by what a person sees.

import type { Locator, Page } from "@playwright/test";
import { type Params, renderMessage } from "@/lib/i18n/core";
import { en } from "@/locales/en";
import { ru } from "@/locales/ru";

type EnKey = keyof typeof en;

/** English catalog text with `{params}` filled in (the suite runs in English unless a test switches). */
export function text(key: EnKey, params: Params = {}): string {
  return renderMessage("en", en[key], params);
}

/** Russian catalog text with `{params}` filled in. */
export function textRu(key: keyof typeof ru, params: Params = {}): string {
  return renderMessage("ru", ru[key], params);
}

export const dock = (page: Page) => page.getByRole("navigation", { name: "Clade" });
export const playButton = (page: Page) => dock(page).locator("button[data-state]");
export const accountTrigger = (page: Page) =>
  dock(page).getByRole("button", { name: /^(Account:|Add an account|Аккаунт:|Добавить аккаунт)/ });
export const profileTrigger = (page: Page) =>
  dock(page).getByRole("button", { name: /^(Profile:|Create a profile|Профиль:|Создать профиль)/ });
export const settingsButton = (page: Page) =>
  dock(page).getByRole("button", { name: /^(Settings|Настройки)$/ });
export const headline = (page: Page) => page.getByRole("heading", { level: 1 });

/** The open Settings dialog, whichever language it is shown in. */
export const settingsDialog = (page: Page) =>
  page.getByRole("dialog", { name: /^(Settings|Настройки)$/ });

/** Opens Settings from the dock and waits for the dialog. */
export async function openSettings(page: Page): Promise<Locator> {
  await settingsButton(page).click();
  const dialog = settingsDialog(page);
  await dialog.waitFor();
  return dialog;
}

/** Resolves once the headline has finished its fade (no animation left on it). */
export async function headlineSettled(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (document.querySelector("h1")?.getAnimations({ subtree: true }).length ?? 1) === 0,
  );
}

/** The currently focused element. */
export const focused = (page: Page): Locator => page.locator(":focus");
