import { useEffect, useRef, useState, type PointerEvent } from "react";
import { SettingsIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Account } from "@/lib/accounts/api";
import { useT } from "@/lib/i18n";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";
import { PlayerHead } from "./PlayerHead";

interface Props {
  accounts: readonly Account[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onManage: (id: string) => void;
  onAdd: () => void;
}

const RIGHT_REVEAL_PX = 76;

const TRIGGER =
  "dock-item group flex h-12 cursor-default items-center gap-2 rounded-[1.25rem] pr-3.5 pl-2 outline-hidden hover:bg-cream/[0.07] focus-visible:ring-2 focus-visible:ring-clay-soft data-popup-open:bg-cream/[0.1]";

/**
 * The dock's account control: the active account (Minecraft head and Java profile name) and a
 * compact menu to switch. Each row highlights as one full-width pill, and the manage gear appears
 * inside that highlight when moving the pointer toward the right edge (or focusing it via keyboard).
 */
export function AccountMenu({ accounts, activeId, onSelect, onManage, onAdd }: Props) {
  const t = useT();
  const active = accounts.find((a) => a.id === activeId) ?? accounts[0];
  const [rightHoverId, setRightHoverId] = useState<string | null>(null);
  const [gearFocusedId, setGearFocusedId] = useState<string | null>(null);
  const actionTimerRef = useRef<number | null>(null);
  const radioRefs = useRef(new Map<string, HTMLElement>());
  const manageRefs = useRef(new Map<string, HTMLElement>());

  useEffect(
    () => () => {
      if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current);
    },
    [],
  );

  const scheduleMenuAction = (action: () => void) => {
    if (actionTimerRef.current !== null) window.clearTimeout(actionTimerRef.current);
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = null;
      action();
    }, 0);
  };

  const updateRightZone = (id: string, e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nearRight = e.clientX >= rect.right - RIGHT_REVEAL_PX;
    setRightHoverId((prev) => (nearRight ? (prev === id ? prev : id) : prev === id ? null : prev));
  };

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) {
          setRightHoverId(null);
          setGearFocusedId(null);
        }
      }}
    >
      <DropdownMenuTrigger
        onClick={() => playSound("click")}
        aria-label={
          active ? t("account.trigger", { name: active.username }) : t("account.triggerNone")
        }
        className={TRIGGER}
      >
        <PlayerHead
          account={active}
          className="ring-cream/10 size-8 shrink-0 rounded-[0.5rem] ring-1"
        />
        <span className="text-cream/85 group-hover:text-cream max-w-[9.5rem] -translate-y-px truncate text-[0.875rem] leading-tight font-medium tracking-[0.005em] transition-colors duration-200">
          {active ? active.username : t("account.signIn")}
        </span>
        {active?.needsSignIn && (
          <span
            aria-hidden
            title={t("account.needsSignIn")}
            className="bg-clay-soft size-2 shrink-0 rounded-full forced-colors:border forced-colors:border-[ButtonText]"
          />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={14}
        className="glass-menu flex max-h-[min(22rem,var(--available-height))] w-[max(var(--anchor-width),16rem)] flex-col overflow-hidden rounded-[1.25rem] p-1.5 duration-200"
      >
        {active && (
          <>
            <div className="menu-scroll min-h-0 flex-1 overflow-y-auto">
              <DropdownMenuRadioGroup
                value={active.id}
                onValueChange={(id: string) => {
                  playSound("select");
                  onSelect(id);
                }}
                className="flex flex-col gap-0.5"
              >
                {accounts.map((a) => {
                  const isChecked = a.id === active.id;
                  const gearVisible = rightHoverId === a.id || gearFocusedId === a.id;
                  return (
                    <div
                      key={a.id}
                      role="none"
                      data-menu-row=""
                      onPointerEnter={(e) => updateRightZone(a.id, e)}
                      onPointerMove={(e) => updateRightZone(a.id, e)}
                      onPointerLeave={() =>
                        setRightHoverId((prev) => (prev === a.id ? null : prev))
                      }
                      className={cn(
                        "hover:bg-cream/[0.1] has-[:focus]:bg-cream/[0.1] relative flex items-center rounded-[0.875rem] transition-colors duration-150",
                        isChecked && "bg-cream/[0.06]",
                      )}
                    >
                      <DropdownMenuRadioItem
                        ref={(el) => {
                          if (el) radioRefs.current.set(a.id, el);
                          else radioRefs.current.delete(a.id);
                        }}
                        value={a.id}
                        closeOnClick
                        onKeyDown={(e) => {
                          if (e.key === "ArrowRight") {
                            e.preventDefault();
                            e.stopPropagation();
                            manageRefs.current.get(a.id)?.focus();
                          }
                        }}
                        className={cn(
                          "text-cream/80 data-[checked]:text-cream focus:text-cream [&_[data-slot=dropdown-menu-radio-item-indicator]]:text-clay-soft min-h-11 w-full min-w-0 flex-1 gap-2.5 rounded-[0.875rem] bg-transparent py-1.5 pr-15 pl-2.5 transition-colors duration-150 focus:bg-transparent [&_[data-slot=dropdown-menu-radio-item-indicator]]:right-3 [&_[data-slot=dropdown-menu-radio-item-indicator]]:transition-transform [&_[data-slot=dropdown-menu-radio-item-indicator]]:duration-150",
                          gearVisible &&
                            "[&_[data-slot=dropdown-menu-radio-item-indicator]]:-translate-x-7",
                        )}
                      >
                        <PlayerHead
                          account={a}
                          className="ring-cream/10 size-7 shrink-0 rounded-[0.4rem] ring-1"
                        />
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span className="truncate text-[0.875rem] font-medium">{a.username}</span>
                          {a.needsSignIn && (
                            <span className="text-cream/75 text-[0.75rem]">
                              {t("account.needsSignIn")}
                            </span>
                          )}
                        </span>
                      </DropdownMenuRadioItem>
                      <DropdownMenuItem
                        ref={(el) => {
                          if (el) manageRefs.current.set(a.id, el);
                          else manageRefs.current.delete(a.id);
                        }}
                        aria-label={t("account.manage", { name: a.username })}
                        onFocus={() => setGearFocusedId(a.id)}
                        onBlur={() => setGearFocusedId((prev) => (prev === a.id ? null : prev))}
                        onPointerLeave={() =>
                          setGearFocusedId((prev) => (prev === a.id ? null : prev))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            e.stopPropagation();
                            radioRefs.current.get(a.id)?.focus();
                          }
                        }}
                        className={cn(
                          "absolute top-1/2 right-1.5 z-10 size-8 shrink-0 -translate-y-1/2 justify-center rounded-[0.625rem] bg-transparent p-0 transition-[opacity,background-color,color] duration-150",
                          gearVisible
                            ? "text-cream/80 hover:bg-cream/[0.12] hover:text-cream focus:bg-cream/[0.12] focus:text-cream opacity-100"
                            : "text-cream/70 opacity-0 focus:bg-transparent forced-colors:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
                        )}
                        onClick={() => {
                          playSound("click");
                          scheduleMenuAction(() => onManage(a.id));
                        }}
                      >
                        <SettingsIcon aria-hidden strokeWidth={1.75} className="size-4" />
                      </DropdownMenuItem>
                    </div>
                  );
                })}
              </DropdownMenuRadioGroup>
            </div>
            <DropdownMenuSeparator className="bg-cream/[0.08] my-1.5 shrink-0" />
          </>
        )}
        <DropdownMenuItem
          className="text-cream/85 focus:bg-cream/[0.1] focus:text-cream min-h-11 shrink-0 rounded-[0.875rem] py-1.5 pl-3 text-[0.875rem] font-medium transition-colors duration-150"
          onClick={() => {
            playSound("click");
            scheduleMenuAction(onAdd);
          }}
        >
          {t("account.add")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
