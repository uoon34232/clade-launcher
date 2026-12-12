import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SKIN_BYTES, type AccountsSnapshot, type Appearance } from "@/lib/accounts/api";
import { setLocale } from "@/lib/i18n";
import { BackendError } from "@/lib/ipc";
import { READY_ACCOUNTS, readyAccountsClient } from "@/test/testAccounts";
import { testSkin } from "@/test/testSkin";
import { AccountAppearance } from "./AccountAppearance";

vi.mock("@/lib/sound/soundService", () => ({ playSound: vi.fn(() => true) }));

const CAPE = "11111111-2222-4333-8444-555555555555";
const CAPE_2 = "22222222-3333-4444-8555-666666666666";
const look: Appearance = {
  skinModel: "slim",
  hasCustomSkin: false,
  capes: [{ id: CAPE, alias: "Migrator", active: false }],
};

function Harness(props: Omit<Parameters<typeof AccountAppearance>[0], "setRecovering">) {
  const [, setRecovering] = useState(false);
  return <AccountAppearance {...props} setRecovering={setRecovering} />;
}

function setup(
  over: Partial<ReturnType<typeof readyAccountsClient>> = {},
  needsSignIn = false,
  onVaultReset?: (snapshot: AccountsSnapshot) => void,
) {
  const api = { ...readyAccountsClient(), ...over };
  api.appearance = over.appearance ?? vi.fn(() => Promise.resolve(look));
  const view = render(
    <Harness
      account={{ id: "acc", needsSignIn }}
      skin
      cape
      api={api}
      onVaultReset={onVaultReset}
    />,
  );
  return { api, ...view };
}

const choose = (name = "skin.png", bytes = 32) => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  const file = new File([new Uint8Array(bytes)], name, { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(new ArrayBuffer(bytes)),
  });
  fireEvent.change(input, { target: { files: [file] } });
};

beforeEach(() => setLocale("en"));
afterEach(() => cleanup());

describe("account appearance", () => {
  it("reflects the account's current model and lists the capes it owns", async () => {
    setup();
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Slim" }).getAttribute("aria-checked")).toBe("true"),
    );
    expect(screen.getByText("Migrator")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Equip Migrator" })).toBeTruthy();
  });

  it("uploads with the chosen model and never twice at once", async () => {
    let finish: (l: Appearance) => void = () => undefined;
    const setSkin = vi.fn(() => new Promise<Appearance>((r) => (finish = r)));
    const { api } = setup({ setSkin });
    await waitFor(() => expect(screen.getByText("Migrator")).toBeTruthy());
    fireEvent.click(screen.getByRole("radio", { name: "Classic" }));
    choose();
    await waitFor(() => expect(api.setSkin).toHaveBeenCalledTimes(1));
    expect(api.setSkin).toHaveBeenCalledWith("acc", "classic", expect.any(Uint8Array));
    expect(screen.getByRole("button", { name: "Uploading…" })).toHaveProperty("disabled", true);
    choose("second.png"); // meanwhile: ignored
    finish({ skinModel: "classic", hasCustomSkin: true, capes: [] });
    await waitFor(() =>
      expect(screen.getByText("No capes available for this account.")).toBeTruthy(),
    );
    expect(api.setSkin).toHaveBeenCalledTimes(1);
  });

  it("persists skin model switches immediately when hasCustomSkin is true and reverts on error", async () => {
    const customLook: Appearance = {
      skinModel: "slim",
      hasCustomSkin: true,
      capes: [{ id: CAPE, alias: "Migrator", active: false }],
    };
    const setSkinModel = vi
      .fn<NonNullable<ReturnType<typeof readyAccountsClient>["setSkinModel"]>>()
      .mockResolvedValueOnce({ ...customLook, skinModel: "classic" })
      .mockRejectedValueOnce(new BackendError("slow down", "rate_limited"));
    const { api } = setup({
      appearance: vi.fn(() => Promise.resolve(customLook)),
      setSkinModel,
    });
    await screen.findByText("Migrator");

    fireEvent.click(screen.getByRole("radio", { name: "Classic" }));
    await waitFor(() => expect(api.setSkinModel).toHaveBeenCalledWith("acc", "classic"));
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Classic" }).getAttribute("aria-checked")).toBe(
        "true",
      ),
    );

    fireEvent.click(screen.getByRole("radio", { name: "Slim" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too many skin changes. Try again later.",
    );
    expect(screen.getByRole("radio", { name: "Classic" }).getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("keeps the look and says it in words when a change is refused", async () => {
    const setCape = vi.fn(() => Promise.reject(new BackendError("no", "cape_not_owned")));
    setup({ setCape });
    fireEvent.click(await screen.findByRole("button", { name: "Equip Migrator" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This account doesn’t own that cape.",
    );
    expect(screen.getByRole("button", { name: "Equip Migrator" })).toBeTruthy();
  });

  it("asks nothing and offers nothing for an account that has to sign in again", () => {
    const { api } = setup({}, true);
    expect(api.appearance).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "Sign in again to change your Minecraft appearance.",
    );
    expect(screen.queryByRole("button", { name: "Upload skin" })).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("speaks Russian", async () => {
    setLocale("ru");
    setup();
    expect(await screen.findByRole("button", { name: "Надеть «Migrator»" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Тонкая" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Классическая" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Загрузить скин" })).toBeTruthy();
  });

  it("forwards the updated accounts snapshot when Start fresh resets a locked vault", async () => {
    const onVaultReset = vi.fn();
    const appearance = vi.fn(() => Promise.reject(new BackendError("locked", "vault_locked")));
    setup({ appearance }, false, onVaultReset);
    fireEvent.click(await screen.findByRole("button", { name: "Forgot passphrase?" }));
    fireEvent.click(screen.getByRole("button", { name: "Start fresh" }));
    await waitFor(() => expect(onVaultReset).toHaveBeenCalledWith(READY_ACCOUNTS));
  });

  it("rejects an oversized skin file with a clear 256 KB message and hides Try again", async () => {
    const { api } = setup();
    await screen.findByText("Migrator");
    choose("huge.png", MAX_SKIN_BYTES + 1);
    expect(api.setSkin).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Choose a skin PNG of 256 KB or smaller.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows a load error and reloads appearance when Try again is clicked", async () => {
    const appearance = vi
      .fn()
      .mockRejectedValueOnce(new BackendError("offline", "offline"))
      .mockResolvedValueOnce(look);
    const { api } = setup({ appearance });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Connect to the internet to change your Minecraft appearance.",
    );
    expect(screen.queryByLabelText("Passphrase")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Migrator");
    expect(api.appearance).toHaveBeenCalledTimes(2);
    expect(api.appearance).toHaveBeenCalledWith("acc");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disables Unlock while the passphrase is empty and shows a vault error when unlocking fails", async () => {
    const appearance = vi.fn(() => Promise.reject(new BackendError("locked", "vault_locked")));
    const unlockVault = vi.fn(() => Promise.reject(new BackendError("bad", "passphrase_mismatch")));
    const { api } = setup({ appearance, unlockVault });
    const input = await screen.findByLabelText<HTMLInputElement>("Passphrase");
    const unlock = screen.getByRole("button", { name: "Unlock" });
    expect(unlock).toHaveProperty("disabled", true);
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(input.getAttribute("aria-describedby")).toBeNull();

    fireEvent.submit(input.closest("form")!);
    expect(api.unlockVault).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "wrong-pass" } });
    expect(unlock).toHaveProperty("disabled", false);
    fireEvent.click(unlock);

    await waitFor(() => expect(api.unlockVault).toHaveBeenCalledWith("wrong-pass"));
    const error = await screen.findByText("That passphrase doesn’t match.");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.id).toBe("appearance-unlock-error");
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("appearance-unlock-error");
    expect(unlock).toHaveProperty("disabled", true);
    expect(document.activeElement).toBe(input);
  });

  it("unlocks a locked vault with the passphrase and reloads appearance", async () => {
    const appearance = vi
      .fn()
      .mockRejectedValueOnce(new BackendError("locked", "vault_locked"))
      .mockResolvedValueOnce(look);
    const unlockVault = vi.fn(() => Promise.resolve());
    const { api } = setup({ appearance, unlockVault });
    const input = await screen.findByLabelText("Passphrase");
    fireEvent.change(input, { target: { value: "correct-passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(api.unlockVault).toHaveBeenCalledWith("correct-passphrase"));
    await screen.findByText("Migrator");
    expect(api.appearance).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("Passphrase")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows Equipped · Hide on the active cape, steps to unnamed capes, and hides an active cape", async () => {
    const activeLook: Appearance = {
      skinModel: "slim",
      hasCustomSkin: true,
      capes: [
        { id: CAPE, alias: "Migrator", active: true },
        { id: CAPE_2, alias: null, active: false },
      ],
    };
    const hiddenLook: Appearance = {
      skinModel: "slim",
      hasCustomSkin: true,
      capes: [
        { id: CAPE, alias: "Migrator", active: false },
        { id: CAPE_2, alias: null, active: false },
      ],
    };
    const setCape = vi.fn(() => Promise.resolve(hiddenLook));
    const { api } = setup({
      appearance: vi.fn(() => Promise.resolve(activeLook)),
      setCape,
    });
    await screen.findByText("Migrator");
    expect(screen.getByRole("button", { name: "Equipped · Hide" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Equip Migrator" })).toBeNull();

    // Step to the second cape via carousel arrow
    fireEvent.click(screen.getByRole("button", { name: "Next cape" }));
    expect(screen.getByText("Cape 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Equip Cape 2" })).toBeTruthy();

    // Step back to the equipped cape and click Equipped · Hide
    fireEvent.click(screen.getByRole("button", { name: "Previous cape" }));
    fireEvent.click(screen.getByRole("button", { name: "Equipped · Hide" }));
    await waitFor(() => expect(api.setCape).toHaveBeenCalledWith("acc", null));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Equipped · Hide" })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Equip Migrator" })).toBeTruthy();
  });

  it("disables Forgot passphrase while inline unlock is in flight or when AccountAppearance is disabled", async () => {
    let rejectUnlock!: (err: unknown) => void;
    const appearance = vi.fn(() => Promise.reject(new BackendError("locked", "vault_locked")));
    const unlockVault = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectUnlock = reject;
        }),
    );
    const { api } = setup({ appearance, unlockVault });

    const input = await screen.findByLabelText("Passphrase");
    fireEvent.change(input, { target: { value: "attempt" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    const forgot = screen.getByRole<HTMLButtonElement>("button", { name: "Forgot passphrase?" });
    expect(forgot.disabled).toBe(true);

    await act(async () => {
      rejectUnlock(new BackendError("bad", "passphrase_mismatch"));
      await Promise.resolve();
    });
    expect(forgot.disabled).toBe(false);
    expect(document.activeElement).toBe(input);

    cleanup();
    const disabledApi = {
      ...api,
      appearance: vi.fn(() => Promise.reject(new BackendError("locked", "vault_locked"))),
    };
    render(
      <Harness account={{ id: "acc", needsSignIn: false }} skin cape api={disabledApi} disabled />,
    );
    expect(
      (await screen.findByRole<HTMLButtonElement>("button", { name: "Forgot passphrase?" }))
        .disabled,
    ).toBe(true);
  });

  it("renders the inline 3D cape carousel, spins 360 degrees on hover, rotates with LMB drag, and keeps switched capes stationary", async () => {
    const capeTexture = testSkin(64, 32);
    const appearance = vi.fn(() =>
      Promise.resolve<Appearance>({
        skinModel: "slim",
        hasCustomSkin: true,
        capes: [
          {
            id: CAPE,
            alias: "Pan",
            active: true,
            texture: capeTexture,
            textureDimensions: { width: 64, height: 32 },
          },
          { id: CAPE_2, alias: "Migrator", active: false },
        ],
      }),
    );
    setup({ appearance });
    await screen.findByText("Pan");

    const preview = document.querySelector<HTMLElement>("[data-cape-preview]");
    expect(preview).not.toBeNull();
    expect(preview?.getAttribute("aria-label")).toBe("Cape preview: Pan");
    expect(preview?.querySelectorAll("[data-cape-face]")).toHaveLength(6);

    const figure = preview!.querySelector<HTMLElement>("[data-cape-figure]")!;
    const hitbox = preview!.querySelector<HTMLElement>("[data-cape-hitbox]")!;
    expect(figure.getAttribute("data-spin-turns")).toBe("0");
    expect(figure.style.transform).toContain("rotateY(16deg)");

    vi.spyOn(performance, "now").mockReturnValue(1000);
    fireEvent.mouseEnter(hitbox);
    expect(figure.getAttribute("data-spin-turns")).toBe("1");
    expect(figure.style.transform).toContain("rotateY(376deg)");

    vi.spyOn(performance, "now").mockReturnValue(1700);
    fireEvent.mouseEnter(hitbox);
    expect(figure.getAttribute("data-spin-turns")).toBe("1");
    expect(figure.style.transform).toContain("rotateY(376deg)");

    fireEvent.mouseLeave(hitbox);
    fireEvent.mouseEnter(hitbox);
    expect(figure.getAttribute("data-spin-turns")).toBe("2");
    expect(figure.style.transform).toContain("rotateY(736deg)");

    fireEvent.click(screen.getByRole("button", { name: "Next cape" }));
    expect(screen.getByText("Migrator")).toBeTruthy();
    const migratorStage = document.querySelector<HTMLElement>("[data-cape-stage]")!;
    const migratorFigure = migratorStage.querySelector<HTMLElement>("[data-cape-figure]")!;
    expect(migratorFigure).not.toBe(figure);
    expect(migratorFigure.getAttribute("data-spin-turns")).toBe("0");
    expect(migratorFigure.getAttribute("data-angle-y")).toBe("16");
    expect(migratorFigure.style.transform).toContain("rotateY(16deg)");

    vi.spyOn(performance, "now").mockReturnValue(2500);
    fireEvent.pointerDown(migratorStage, { button: 0, pointerId: 1, clientX: 100, clientY: 120 });
    expect(migratorFigure.getAttribute("data-dragging")).toBe("true");

    fireEvent.pointerMove(migratorStage, { pointerId: 1, clientX: 150, clientY: 110 });
    expect(Number(migratorFigure.getAttribute("data-angle-y"))).toBeGreaterThan(70);

    fireEvent.pointerUp(migratorStage, { pointerId: 1 });
    expect(migratorFigure.getAttribute("data-dragging")).toBeNull();
  });

  it("computes s = 3 UV scale for a 66x51 (3x compact 22x17) cape instead of 66/64", async () => {
    const compact3x = testSkin(66, 51);
    const appearance = vi.fn(() =>
      Promise.resolve<Appearance>({
        skinModel: "classic",
        hasCustomSkin: true,
        capes: [
          {
            id: CAPE,
            alias: "Compact3x",
            active: true,
            texture: compact3x,
            textureDimensions: { width: 66, height: 51 },
          },
        ],
      }),
    );
    setup({ appearance });
    await screen.findByText("Compact3x");

    const frontFace = document.querySelector<HTMLElement>('[data-cape-face="front"]')!;
    expect(frontFace.style.width).toBe("60px");
    expect(frontFace.style.height).toBe("96px");
    const frontSvg = frontFace.querySelector("svg")!;
    // u=1, v=1, uw=10, vh=16 with s = 66 / 22 = 3 -> viewBox="3 3 30 48"
    expect(frontSvg.getAttribute("viewBox")).toBe("3 3 30 48");
  });

  it("retries the failed skin upload or model change instead of only reloading appearance", async () => {
    const customLook: Appearance = {
      skinModel: "slim",
      hasCustomSkin: true,
      capes: [{ id: CAPE, alias: "Migrator", active: false }],
    };
    const setSkin = vi
      .fn<ReturnType<typeof readyAccountsClient>["setSkin"]>()
      .mockRejectedValueOnce(new BackendError("offline", "offline"))
      .mockResolvedValueOnce({ ...customLook, skinModel: "slim" });
    const setSkinModel = vi
      .fn<NonNullable<ReturnType<typeof readyAccountsClient>["setSkinModel"]>>()
      .mockRejectedValueOnce(new BackendError("offline", "offline"))
      .mockResolvedValueOnce({ ...customLook, skinModel: "classic" });
    const appearance = vi.fn(() => Promise.resolve(customLook));
    const { api } = setup({ appearance, setSkin, setSkinModel });
    await screen.findByText("Migrator");
    expect(api.appearance).toHaveBeenCalledTimes(1);

    // 1. Failed skin upload -> Try again retries setSkin with the same bytes and model.
    choose("retry-skin.png", 40);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Connect to the internet to change your Minecraft appearance.",
    );
    expect(api.setSkin).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.setSkin).toHaveBeenCalledTimes(2));
    expect(api.appearance).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    // 2. Failed skin model toggle -> Try again retries setSkinModel instead of reloading.
    fireEvent.click(screen.getByRole("radio", { name: "Classic" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Connect to the internet to change your Minecraft appearance.",
    );
    expect(api.setSkinModel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("radio", { name: "Slim" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.setSkinModel).toHaveBeenCalledTimes(2));
    expect(api.setSkinModel).toHaveBeenLastCalledWith("acc", "classic");
    expect(api.appearance).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Classic" }).getAttribute("aria-checked")).toBe(
        "true",
      ),
    );
  });
});
