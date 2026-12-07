// Frontend side of the account list. Metadata only (profile name, UUID, sign-in state): tokens
// never reach the frontend. Accounts are independent from instances; selecting one changes only
// which account the launcher will use, never a profile.
//
// Thin, validating wrapper over Rust commands. Outside the launcher nothing is invented.

import { call, listenEvent } from "@/lib/ipc";

export interface SkinDimensions {
  width: number;
  height: number;
}

export interface Account {
  id: string;
  /** The Minecraft Java profile name. */
  username: string;
  uuid: string;
  needsSignIn: boolean;
  /**
   * The account's current Minecraft skin texture as an inline PNG, cached by the backend from the
   * account's own profile. The avatar is cut out of it (see PlayerHead); null draws a placeholder.
   */
  skin: string | null;
  /** Pre-parsed pixel dimensions of `skin`, when `skin` is a valid skin PNG. */
  skinDimensions?: SkinDimensions | null;
}

export interface Capabilities {
  signIn: boolean;
  skin: boolean;
  cape: boolean;
}

export interface AccountsSnapshot {
  accounts: Account[];
  active: string | null;
  capabilities: Capabilities;
}

export const NO_ACCOUNTS: AccountsSnapshot = {
  accounts: [],
  active: null,
  capabilities: { signIn: false, skin: false, cape: false },
};

/** The largest skin file the launcher sends (the backend enforces the same bound). */
export const MAX_SKIN_BYTES = 256 * 1024;

const SKIN_PREFIX = "data:image/png;base64,";
const MAX_SKIN_BASE64_LEN = Math.ceil((MAX_SKIN_BYTES * 4) / 3) + 64;

function isValidBase64Payload(s: string, start: number): boolean {
  let pad = 0;
  if (s.charCodeAt(s.length - 1) === 61) pad++;
  if (pad === 1 && s.charCodeAt(s.length - 2) === 61) pad++;
  for (let i = start, end = s.length - pad; i < end; i++) {
    const c = s.charCodeAt(i);
    const ok =
      (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47;
    if (!ok) return false;
  }
  return true;
}

function readPngHeader(dataUri: string): SkinDimensions | null {
  if (!dataUri.startsWith(SKIN_PREFIX)) return null;
  const b64Len = dataUri.length - SKIN_PREFIX.length;
  if (b64Len < 32 || b64Len > MAX_SKIN_BASE64_LEN || b64Len % 4 !== 0) return null;
  let bytes: string;
  try {
    bytes = atob(dataUri.slice(22, 54)); // the first 24 bytes: signature, IHDR length and type, width, height
  } catch {
    return null;
  }
  if (!bytes.startsWith("\x89PNG\r\n\x1a\n") || bytes.slice(12, 16) !== "IHDR") return null;
  const u32 = (at: number) =>
    ((bytes.charCodeAt(at) << 24) |
      (bytes.charCodeAt(at + 1) << 16) |
      (bytes.charCodeAt(at + 2) << 8) |
      bytes.charCodeAt(at + 3)) >>>
    0;
  return { width: u32(16), height: u32(20) };
}

/**
 * The pixel size of an inline skin PNG, read from its header: 64 times a whole factor wide, as
 * tall as wide or (the old format) half as tall. Null when it is not such an image. The head and
 * hat layers are cut out of it with `width / 64` as the scale.
 */
export function skinSize(dataUri: string): SkinDimensions | null {
  const size = readPngHeader(dataUri);
  if (!size) return null;
  const { width: w, height: h } = size;
  const ok = w >= 64 && w <= 1024 && w % 64 === 0 && (h === w || h * 2 === w);
  if (!ok || !isValidBase64Payload(dataUri, SKIN_PREFIX.length)) return null;
  return size;
}

/**
 * The pixel size of an inline cape PNG (`64x32` or a whole multiple up to `1024`, `64x64`, or
 * unpadded `22x17` multiples), read from its header. Null when it is not such an image.
 */
export function capeSize(dataUri: string): SkinDimensions | null {
  const size = readPngHeader(dataUri);
  if (!size) return null;
  const { width: w, height: h } = size;
  const sheet = w >= 64 && w <= 1024 && w % 64 === 0 && (h === w || h * 2 === w);
  const compact = w >= 22 && w <= 352 && w % 22 === 0 && h * 22 === w * 17;
  if ((!sheet && !compact) || !isValidBase64Payload(dataUri, SKIN_PREFIX.length)) return null;
  return size;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export function parseAccounts(raw: unknown): AccountsSnapshot {
  const o = isObj(raw) ? raw : {};
  const accounts: Account[] = [];
  for (const a of Array.isArray(o.accounts) ? o.accounts : []) {
    if (!isObj(a)) continue;
    const id = str(a.id);
    const username = str(a.username);
    if (!id || !username) continue;
    const rawSkin = str(a.skin);
    const dimensions = rawSkin ? skinSize(rawSkin) : null;
    accounts.push({
      id,
      username,
      uuid: str(a.uuid) ?? "",
      needsSignIn: a.needsSignIn === true,
      // Only an inline PNG of a plausible skin size is ever drawn; nothing is loaded from a URL.
      skin: dimensions ? rawSkin : null,
      skinDimensions: dimensions,
    });
  }
  const c = isObj(o.capabilities) ? o.capabilities : {};
  const active = str(o.active);
  return {
    accounts,
    active: accounts.some((a) => a.id === active) ? active : (accounts[0]?.id ?? null),
    capabilities: { signIn: c.signIn === true, skin: c.skin === true, cape: c.cape === true },
  };
}

/** The two Java skin models. */
export type SkinModel = "classic" | "slim";

/** A cape the account owns. The id is only ever handed back to equip it; it is never shown. */
export interface Cape {
  id: string;
  /** The service's name for the cape, when it gives one. */
  alias: string | null;
  active: boolean;
  /** Cached inline PNG (`data:image/png;base64,...`) from `textures.minecraft.net`, when ready. */
  texture?: string | null;
  /** Pre-parsed pixel dimensions of `texture`, when `texture` is a valid cape PNG. */
  textureDimensions?: SkinDimensions | null;
}

/** What the account's Minecraft profile says about its look right now. */
export interface Appearance {
  /** The model of the active skin; null when the account has no custom skin or it is not reported. */
  skinModel: SkinModel | null;
  hasCustomSkin: boolean;
  capes: Cape[];
}

const CAPE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAppearance(raw: unknown): Appearance {
  const o = isObj(raw) ? raw : {};
  const capes: Cape[] = [];
  for (const c of Array.isArray(o.capes) ? o.capes : []) {
    if (!isObj(c)) continue;
    const id = str(c.id);
    if (!id || !CAPE_ID.test(id)) continue;
    const rawTexture = str(c.texture);
    const dimensions = rawTexture ? capeSize(rawTexture) : null;
    capes.push({
      id,
      alias: str(c.alias),
      active: c.active === true,
      ...(dimensions && rawTexture ? { texture: rawTexture, textureDimensions: dimensions } : {}),
    });
  }
  const skinModel = o.skinVariant === "classic" || o.skinVariant === "slim" ? o.skinVariant : null;
  const hasCustomSkin = typeof o.hasCustomSkin === "boolean" ? o.hasCustomSkin : skinModel !== null;
  return {
    skinModel,
    hasCustomSkin,
    capes,
  };
}

export interface VaultStatus {
  /** An encrypted account store exists in the launcher folder. */
  exists: boolean;
  /** It is unlocked for this session. */
  unlocked: boolean;
}

export type SignInStage = "opening" | "waiting" | "finishing";

export interface DeviceSignInPrompt {
  userCode: string;
  verificationUri: string;
  qrUri: string;
  expiresIn: number;
}

const STAGES: readonly string[] = ["opening", "waiting", "finishing"];
const DEVICE_USER_CODE = /^[A-Z0-9-]{4,24}$/i;
const DEVICE_HOSTS = new Set([
  "microsoft.com",
  "www.microsoft.com",
  "login.live.com",
  "login.microsoftonline.com",
]);

function safeMicrosoftHttpsUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.username !== "" ||
      u.password !== "" ||
      u.port !== "" ||
      u.hash !== "" ||
      !DEVICE_HOSTS.has(u.hostname.toLowerCase())
    ) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

export function parseDevicePrompt(raw: unknown): DeviceSignInPrompt | null {
  if (!isObj(raw)) return null;
  const code = str(raw.userCode)?.trim();
  if (!code || !DEVICE_USER_CODE.test(code) || !/[A-Z0-9]/i.test(code)) return null;
  const verificationUri = safeMicrosoftHttpsUrl(str(raw.verificationUri));
  const qrUri = safeMicrosoftHttpsUrl(str(raw.qrUri));
  if (!verificationUri || !qrUri) return null;
  const expiresRaw =
    typeof raw.expiresIn === "number" && Number.isFinite(raw.expiresIn) ? raw.expiresIn : 900;
  return {
    userCode: code.toUpperCase(),
    verificationUri,
    qrUri,
    expiresIn: Math.max(60, Math.min(1800, Math.round(expiresRaw))),
  };
}

export const accountsApi = {
  list: async () => parseAccounts(await call("list_accounts")),
  select: async (id: string) => parseAccounts(await call("select_account", { id })),
  /** Signs out: removes the account and its stored credentials. Never touches a profile. */
  remove: async (id: string) => parseAccounts(await call("remove_account", { id })),

  // Skin and cape changes are made on the Minecraft account itself, by the backend, with
  // credentials the frontend never sees. Each one names the account; none can name a path or a URL.
  /** The account's current skin model and the capes it owns. */
  appearance: async (id: string) => parseAppearance(await call("account_appearance", { id })),
  /** Uploads PNG bytes as the account's skin with the chosen model. The backend checks the image. */
  setSkin: async (id: string, model: SkinModel, png: Uint8Array) =>
    parseAppearance(await call("set_account_skin", { id, variant: model, png: Array.from(png) })),
  /** Switches the arm model of the account's active custom skin. */
  setSkinModel: async (id: string, model: SkinModel) =>
    parseAppearance(await call("set_account_skin_variant", { id, variant: model })),
  /** Equips one of the account's own capes, or hides the cape (null). */
  setCape: async (id: string, capeId: string | null) =>
    parseAppearance(await call("set_account_cape", { id, capeId })),

  vaultStatus: async (): Promise<VaultStatus> => {
    const raw = await call("vault_status");
    const o = isObj(raw) ? raw : {};
    return { exists: o.exists === true, unlocked: o.unlocked === true };
  },
  /** The passphrase goes straight to the backend and is never kept here. */
  createVault: async (passphrase: string): Promise<void> => {
    await call("create_vault", { passphrase });
  },
  unlockVault: async (passphrase: string): Promise<void> => {
    await call("unlock_vault", { passphrase });
  },
  /**
   * Runs Microsoft's official sign-in in the system browser and resolves with the updated list.
   * Pass an account id to sign that same account in again. Rejects with a `BackendError` whose
   * `code` is "cancelled" when the person stops it.
   */
  signIn: async (accountId: string | null) =>
    parseAccounts(await call("begin_sign_in", { accountId })),
  /**
   * Runs Microsoft's official OAuth 2.0 device-code sign-in so the person can scan a QR code on
   * their phone and approve the sign-in there. Emits `device-sign-in-code` with the QR URL and
   * one-time code while waiting.
   */
  deviceSignIn: async (accountId: string | null) =>
    parseAccounts(await call("begin_device_sign_in", { accountId })),
  /**
   * "Start fresh": archives the old encrypted sign-in store (kept inside the Clade folder, never
   * deleted) and makes every account sign in again. Only while the vault is locked, missing or
   * unreadable. Resolves with the updated account list.
   */
  resetVault: async () => parseAccounts(await call("reset_vault")),
  cancelSignIn: async (): Promise<void> => {
    await call("cancel_sign_in");
  },
  /** Progress of a running sign-in. Returns a function that stops listening. */
  onSignInProgress: async (callback: (stage: SignInStage) => void): Promise<() => void> =>
    listenEvent<unknown>("sign-in-progress", (payload) => {
      if (typeof payload === "string" && STAGES.includes(payload)) callback(payload as SignInStage);
    }),
  /** Device-code prompt (QR URL + one-time code) for phone sign-in. */
  onDeviceSignInCode: async (callback: (prompt: DeviceSignInPrompt) => void): Promise<() => void> =>
    listenEvent<unknown>("device-sign-in-code", (payload) => {
      const parsed = parseDevicePrompt(payload);
      if (parsed) callback(parsed);
    }),
};

/** The backend finished fetching avatars in the background: list the accounts again. */
async function onChanged(callback: () => void): Promise<() => void> {
  return listenEvent<unknown>("accounts-changed", () => callback());
}

export const accountsEvents = { onChanged };

// `onChanged` and `setSkinModel` are optional for custom partial test mocks.
export type AccountsApi = Omit<typeof accountsApi, "setSkinModel"> &
  Partial<Pick<typeof accountsApi, "setSkinModel">> &
  Partial<typeof accountsEvents>;
