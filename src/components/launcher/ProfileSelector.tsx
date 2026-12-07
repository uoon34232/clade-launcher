import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronUpIcon, SettingsIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { profileDetail, profileLabel } from "@/features/launcher/profileUi";
import type { ProfileSummary } from "@/lib/profiles/api";
import { useT } from "@/lib/i18n";
import { playSound } from "@/lib/sound/soundService";
import { cn } from "@/lib/utils";

interface Props {
  profiles: readonly ProfileSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onManage: (id: string) => void;
  /** Number of retained profiles in `instances/.removed/`. */
  removedCount?: number;
  /** Opens the dialog to restore retained profiles or open their folder. */
  onOpenRemoved?: () => void;
}

const RIGHT_REVEAL_PX = 76;

const TRIGGER =
  "dock-item group flex h-12 min-w-[clamp(11rem,17vw,14.5rem)] max-w-[min(21rem,36vw)] cursor-default items-center justify-between gap-5 rounded-[1.25rem] bg-cream/[0.065] pr-3 pl-4 text-left outline-hidden hover:bg-cream/[0.11] focus-visible:ring-2 focus-visible:ring-clay-soft data-popup-open:bg-cream/[0.13]";

/**
 * The dock's profile control: shows the selected profile ("Survival"), lists existing profiles in
 * full-width highlighted rows whose settings gear appears when moving toward the right edge, and
 * keeps "+ Create profile" below.
 */
export function ProfileSelector({
  profiles,
  selectedId,
  onSelect,
  onCreate,
  onManage,
  removedCount = 0,
  onOpenRemoved,
}: Props) {
  const t = useT();
  const current = profiles.find((p) => p.id === selectedId) ?? profiles[0];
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

  if (!current) {
    return (
      <button
        type="button"
        className={TRIGGER}
        onClick={() => {
          playSound("click");
          onCreate();
        }}
      >
        <span className="text-cream -translate-y-px text-[0.9375rem] leading-none font-medium tracking-[0.005em]">
          {t("profile.createFirst")}
        </span>
        <span aria-hidden className="text-cream/75 text-[1.125rem] leading-none">
          +
        </span>
      </button>
    );
  }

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
        aria-label={t("profile.trigger", { label: profileLabel(current) })}
        className={TRIGGER}
      >
        <span className="text-cream -translate-y-px truncate text-[0.9375rem] leading-[1.4] font-medium tracking-[0.005em]">
          {profileLabel(current)}
        </span>
        <ChevronUpIcon
          aria-hidden
          strokeWidth={1.75}
          className="text-cream/75 ease-out-soft group-hover:text-cream group-data-popup-open:text-cream size-4 shrink-0 transition-[transform,color] duration-200 group-data-popup-open:rotate-180"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="center"
        sideOffset={14}
        className="glass-menu flex max-h-[min(24rem,var(--available-height))] w-[max(var(--anchor-width),17rem)] flex-col overflow-hidden rounded-[1.25rem] p-1.5 duration-200"
      >
        <div className="menu-scroll min-h-0 flex-1 overflow-y-auto">
          <DropdownMenuRadioGroup
            value={current.id}
            onValueChange={(id: string) => {
              playSound("select");
              onSelect(id);
            }}
            className="flex flex-col gap-0.5"
          >
            {profiles.map((p) => {
              const isChecked = p.id === current.id;
              const gearVisible = rightHoverId === p.id || gearFocusedId === p.id;
              return (
                <div
                  key={p.id}
                  role="none"
                  data-menu-row=""
                  onPointerEnter={(e) => updateRightZone(p.id, e)}
                  onPointerMove={(e) => updateRightZone(p.id, e)}
                  onPointerLeave={() => setRightHoverId((prev) => (prev === p.id ? null : prev))}
                  className={cn(
                    "hover:bg-cream/[0.1] has-[:focus]:bg-cream/[0.1] relative flex items-center rounded-[0.875rem] transition-colors duration-150",
                    isChecked && "bg-cream/[0.06]",
                  )}
                >
                  <DropdownMenuRadioItem
                    ref={(el) => {
                      if (el) radioRefs.current.set(p.id, el);
                      else radioRefs.current.delete(p.id);
                    }}
                    value={p.id}
                    closeOnClick
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight") {
                        e.preventDefault();
                        e.stopPropagation();
                        manageRefs.current.get(p.id)?.focus();
                      }
                    }}
                    className={cn(
                      "text-cream/80 data-[checked]:text-cream focus:text-cream [&_[data-slot=dropdown-menu-radio-item-indicator]]:text-clay-soft min-h-11 w-full min-w-0 flex-1 rounded-[0.875rem] bg-transparent py-1.5 pr-15 pl-3 transition-colors duration-150 focus:bg-transparent [&_[data-slot=dropdown-menu-radio-item-indicator]]:right-3 [&_[data-slot=dropdown-menu-radio-item-indicator]]:transition-transform [&_[data-slot=dropdown-menu-radio-item-indicator]]:duration-150",
                      gearVisible &&
                        "[&_[data-slot=dropdown-menu-radio-item-indicator]]:-translate-x-7",
                    )}
                  >
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate text-[0.875rem] font-medium">{p.name}</span>
                      <span className="text-cream/65 truncate text-[0.75rem]">
                        {profileDetail(p)}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuItem
                    ref={(el) => {
                      if (el) manageRefs.current.set(p.id, el);
                      else manageRefs.current.delete(p.id);
                    }}
                    aria-label={t("profile.manage", { name: p.name })}
                    onFocus={() => setGearFocusedId(p.id)}
                    onBlur={() => setGearFocusedId((prev) => (prev === p.id ? null : prev))}
                    onPointerLeave={() => setGearFocusedId((prev) => (prev === p.id ? null : prev))}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        e.stopPropagation();
                        radioRefs.current.get(p.id)?.focus();
                      }
                    }}
                    className={cn(
                      "absolute top-1/2 right-1.5 z-10 size-8 shrink-0 -translate-y-1/2 justify-center rounded-[0.625rem] bg-transparent p-0 transition-[opacity,background-color,color] duration-150",
                      gearVisible
                        ? "text-cream/80 hover:bg-cream/[0.12] hover:text-cream focus:bg-cream/[0.12] focus:text-cream opacity-100"
                        : "text-cream/65 opacity-0 focus:bg-transparent forced-colors:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
                    )}
                    onClick={() => {
                      playSound("click");
                      scheduleMenuAction(() => onManage(p.id));
                    }}
                  >
                    <SettingsIcon aria-hidden strokeWidth={1.75} className="size-4" />
                  </DropdownMenuItem>
                </div>
              );
            })}
          </DropdownMenuRadioGroup>
        </div>
        <DropdownMenuSeparator className="bg-cream/[0.08] my-1 shrink-0" />
        <DropdownMenuItem
          className="text-cream/85 focus:bg-cream/[0.1] focus:text-cream min-h-10 shrink-0 rounded-[0.875rem] py-1.5 pl-3 text-[0.875rem] font-medium transition-colors duration-150"
          onClick={() => {
            playSound("click");
            scheduleMenuAction(onCreate);
          }}
        >
          {t("profile.create")}
        </DropdownMenuItem>
        {removedCount > 0 && onOpenRemoved && (
          <DropdownMenuItem
            className="text-cream/70 focus:bg-cream/[0.1] focus:text-cream min-h-9 shrink-0 rounded-[0.875rem] py-1.5 pl-3 text-[0.8125rem] transition-colors duration-150"
            onClick={() => {
              playSound("click");
              scheduleMenuAction(onOpenRemoved);
            }}
          >
            {t("profile.removedMenu", { count: removedCount })}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
