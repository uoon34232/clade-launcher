import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { capeSize, type Cape } from "@/lib/accounts/api";
import { useT } from "@/lib/i18n";
import { prefersReducedMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

// Exact 10 : 16 : 1 Minecraft Java cape cuboid proportions (1 texel = 6 CSS px).
const CAPE_W = 60;
const CAPE_H = 96;
const CAPE_D = 6;
const HALF_W = CAPE_W / 2;
const HALF_H = CAPE_H / 2;
const HALF_D = CAPE_D / 2;
const SIDE_LEFT = (CAPE_W - CAPE_D) / 2;
const EDGE_TOP = (CAPE_H - CAPE_D) / 2;

const REST_ANGLE_Y = 16;
const REST_ANGLE_X = 5;
const SPIN_DURATION_MS = 1080;
const DRAG_RELEASE_GUARD_MS = 250;
const DRAG_SENSITIVITY_Y = 1.4;
const DRAG_SENSITIVITY_X = 0.35;

interface DragOrigin {
  pointerId: number;
  startX: number;
  startY: number;
  baseAngleY: number;
  baseAngleX: number;
}

/**
 * Interactive 3D Minecraft cape stage inside the Account dialog's cape carousel.
 * Renders all six faces of the 10x16x1 cape cuboid nearest-neighbour from the cached texture,
 * spins a smooth 360° turn when hovered, and rotates freely when holding LMB and dragging.
 */
export function CapeStage({ cape, name }: { cape: Cape; name: string }) {
  const t = useT();
  const [brokenTexture, setBrokenTexture] = useState<string | null>(null);
  const [spinTurns, setSpinTurns] = useState(0);
  const [angleY, setAngleY] = useState(REST_ANGLE_Y);
  const [angleX, setAngleX] = useState(REST_ANGLE_X);
  const [dragging, setDragging] = useState(false);
  const spinArmedRef = useRef(true);
  const lastSpinAtRef = useRef(0);
  const lastDragEndAtRef = useRef(0);
  const spinFromYRef = useRef(REST_ANGLE_Y);
  const dragOriginRef = useRef<DragOrigin | null>(null);

  useEffect(() => {
    return () => {
      dragOriginRef.current = null;
    };
  }, []);

  const triggerSpin = () => {
    if (!spinArmedRef.current || dragging || prefersReducedMotion()) return;
    const now = performance.now();
    if (lastDragEndAtRef.current > 0 && now - lastDragEndAtRef.current < DRAG_RELEASE_GUARD_MS) {
      return;
    }
    spinArmedRef.current = false;
    spinFromYRef.current = angleY;
    lastSpinAtRef.current = now;
    setSpinTurns((n) => n + 1);
    setAngleY((y) => y + 360);
  };

  const rearmSpin = () => {
    if (!dragging) {
      spinArmedRef.current = true;
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const now = performance.now();
    const elapsed = lastSpinAtRef.current > 0 ? now - lastSpinAtRef.current : SPIN_DURATION_MS;
    let liveY = angleY;
    if (elapsed >= 0 && elapsed < SPIN_DURATION_MS) {
      const progress = elapsed / SPIN_DURATION_MS;
      const eased = 1 - Math.pow(1 - progress, 3);
      liveY = spinFromYRef.current + (angleY - spinFromYRef.current) * eased;
    }
    spinArmedRef.current = false;
    lastSpinAtRef.current = 0;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragOriginRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseAngleY: liveY,
      baseAngleX: angleX,
    };
    setAngleY(liveY);
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || e.pointerId !== origin.pointerId) return;
    const dx = e.clientX - origin.startX;
    const dy = e.clientY - origin.startY;
    setAngleY(origin.baseAngleY + dx * DRAG_SENSITIVITY_Y);
    setAngleX(Math.max(-24, Math.min(24, origin.baseAngleX - dy * DRAG_SENSITIVITY_X)));
  };

  const endDrag = (pointerId?: number) => {
    const origin = dragOriginRef.current;
    if (!origin || (pointerId !== undefined && pointerId !== origin.pointerId)) return;
    dragOriginRef.current = null;
    lastDragEndAtRef.current = performance.now();
    setDragging(false);
  };

  const texture = cape.texture ?? null;
  const dims = texture
    ? cape.textureDimensions !== undefined
      ? cape.textureDimensions
      : capeSize(texture)
    : null;
  const usableTexture = texture && dims && brokenTexture !== texture ? { texture, dims } : null;

  return (
    <div
      role="img"
      aria-label={t("appearance.capePreviewLabel", { name })}
      data-cape-preview={cape.id}
      data-cape-stage=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e.pointerId)}
      onPointerCancel={(e) => endDrag(e.pointerId)}
      onLostPointerCapture={() => endDrag()}
      className={cn(
        "relative flex h-[6.75rem] w-[5.5rem] shrink-0 touch-none items-center justify-center select-none",
        dragging ? "cursor-grabbing" : "cursor-grab",
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-4 bottom-2 h-2 rounded-full bg-black/18 blur-[3px] dark:bg-black/45"
      />
      {/* Stationary 2D hit-box so the rotating 3D silhouette shrinking at 90°/270° never re-triggers hover mid-spin */}
      <div
        data-cape-hitbox=""
        onMouseEnter={triggerSpin}
        onMouseLeave={rearmSpin}
        style={{
          width: `${CAPE_W}px`,
          height: `${CAPE_H}px`,
          perspective: "500px",
        }}
        className="relative flex items-center justify-center"
      >
        <div aria-hidden className="absolute inset-0" />
        <div
          data-cape-figure=""
          data-spin-turns={spinTurns}
          data-angle-y={Math.round(angleY)}
          data-dragging={dragging ? "true" : undefined}
          style={{
            width: `${CAPE_W}px`,
            height: `${CAPE_H}px`,
            transformStyle: "preserve-3d",
            transform: `rotateX(${angleX}deg) rotateY(${angleY}deg)`,
            transition: dragging ? "none" : undefined,
          }}
          className={cn("cape-prism relative", dragging ? "cursor-grabbing" : "cursor-grab")}
        >
          {usableTexture ? (
            <TexturedPrism
              texture={usableTexture.texture}
              width={usableTexture.dims.width}
              height={usableTexture.dims.height}
              onError={() => setBrokenTexture(usableTexture.texture)}
            />
          ) : (
            <FallbackPrism />
          )}
        </div>
      </div>
    </div>
  );
}

function TexturedPrism({
  texture,
  width,
  height,
  onError,
}: {
  texture: string;
  width: number;
  height: number;
  onError: () => void;
}) {
  const scale = height * 22 === width * 17 ? width / 22 : width / 64;
  const face = (
    key: string,
    u: number,
    v: number,
    uw: number,
    vh: number,
    cssW: number,
    cssH: number,
    transform: string,
    extraClass?: string,
    left = 0,
    top = 0,
    reportError = false,
  ) => (
    <div
      key={key}
      data-cape-face={key}
      style={{
        width: `${cssW}px`,
        height: `${cssH}px`,
        left: `${left}px`,
        top: `${top}px`,
        transform,
        backfaceVisibility: "hidden",
      }}
      className={cn("pointer-events-none absolute overflow-hidden", extraClass)}
    >
      <svg
        viewBox={`${u * scale} ${v * scale} ${uw * scale} ${vh * scale}`}
        shapeRendering="crispEdges"
        className="size-full [image-rendering:pixelated]"
        aria-hidden
      >
        <image
          href={texture}
          x="0"
          y="0"
          width={width}
          height={height}
          preserveAspectRatio="none"
          imageRendering="pixelated"
          style={{ imageRendering: "pixelated" }}
          onError={reportError ? onError : undefined}
        />
      </svg>
    </div>
  );

  return (
    <>
      {face(
        "front",
        1,
        1,
        10,
        16,
        CAPE_W,
        CAPE_H,
        `translateZ(${HALF_D}px)`,
        undefined,
        0,
        0,
        true,
      )}
      {face(
        "back",
        12,
        1,
        10,
        16,
        CAPE_W,
        CAPE_H,
        `rotateY(180deg) translateZ(${HALF_D}px)`,
        "brightness-92",
      )}
      {face(
        "left",
        0,
        1,
        1,
        16,
        CAPE_D,
        CAPE_H,
        `rotateY(-90deg) translateZ(${HALF_W}px)`,
        "brightness-82",
        SIDE_LEFT,
        0,
      )}
      {face(
        "right",
        11,
        1,
        1,
        16,
        CAPE_D,
        CAPE_H,
        `rotateY(90deg) translateZ(${HALF_W}px)`,
        "brightness-78",
        SIDE_LEFT,
        0,
      )}
      {face(
        "top",
        1,
        0,
        10,
        1,
        CAPE_W,
        CAPE_D,
        `rotateX(90deg) translateZ(${HALF_H}px)`,
        "brightness-105",
        0,
        EDGE_TOP,
      )}
      {face(
        "bottom",
        11,
        0,
        10,
        1,
        CAPE_W,
        CAPE_D,
        `rotateX(-90deg) translateZ(${HALF_H}px)`,
        "brightness-75",
        0,
        EDGE_TOP,
      )}
    </>
  );
}

function FallbackPrism() {
  const slab = (
    key: string,
    cssW: number,
    cssH: number,
    transform: string,
    cls: string,
    left = 0,
    top = 0,
  ) => (
    <div
      key={key}
      data-cape-face={key}
      style={{
        width: `${cssW}px`,
        height: `${cssH}px`,
        left: `${left}px`,
        top: `${top}px`,
        transform,
        backfaceVisibility: "hidden",
      }}
      className={cn(
        "pointer-events-none absolute forced-colors:border forced-colors:border-[ButtonText]",
        cls,
      )}
    />
  );

  return (
    <>
      <div
        data-cape-face="front"
        style={{
          width: `${CAPE_W}px`,
          height: `${CAPE_H}px`,
          transform: `translateZ(${HALF_D}px)`,
          backfaceVisibility: "hidden",
        }}
        className="bg-clay/85 ring-graphite/15 pointer-events-none absolute flex items-center justify-center overflow-hidden ring-1 ring-inset forced-colors:border forced-colors:border-[ButtonText]"
      >
        <div className="border-cream/30 size-[68%] border-2" />
      </div>
      {slab(
        "back",
        CAPE_W,
        CAPE_H,
        `rotateY(180deg) translateZ(${HALF_D}px)`,
        "bg-clay-active/90 ring-1 ring-inset ring-graphite/15",
      )}
      {slab(
        "left",
        CAPE_D,
        CAPE_H,
        `rotateY(-90deg) translateZ(${HALF_W}px)`,
        "bg-clay-hover",
        SIDE_LEFT,
        0,
      )}
      {slab(
        "right",
        CAPE_D,
        CAPE_H,
        `rotateY(90deg) translateZ(${HALF_W}px)`,
        "bg-clay-active",
        SIDE_LEFT,
        0,
      )}
      {slab(
        "top",
        CAPE_W,
        CAPE_D,
        `rotateX(90deg) translateZ(${HALF_H}px)`,
        "bg-clay-soft/80",
        0,
        EDGE_TOP,
      )}
      {slab(
        "bottom",
        CAPE_W,
        CAPE_D,
        `rotateX(-90deg) translateZ(${HALF_H}px)`,
        "bg-clay-active",
        0,
        EDGE_TOP,
      )}
    </>
  );
}
