import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

interface MobileControlsProps {
  onJoystickMove: (x: number, y: number) => void;
  onCameraRotate: (deltaX: number, deltaY: number) => void;
  onJump: () => void;
  isSwimming?: boolean;
  onAscendChange?: (held: boolean) => void;
  onDiveChange?: (held: boolean) => void;
}

export function MobileControls({
  onJoystickMove,
  onCameraRotate,
  onJump,
  isSwimming = false,
  onAscendChange,
  onDiveChange,
}: MobileControlsProps) {
  const joyContainerRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const camPointerId = useRef<number | null>(null);
  const lastCamPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });

  const maxRadius = 42;

  const updateJoystick = (clientX: number, clientY: number) => {
    const el = joyContainerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    setKnobOffset({ x: dx, y: dy });
    onJoystickMove(dx / maxRadius, dy / maxRadius);
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 select-none">
      {/* Right-half camera look touch pad */}
      <div
        className="pointer-events-auto absolute inset-y-0 right-0 w-1/2 touch-none"
        onPointerDown={(e) => {
          if (camPointerId.current !== null) return;
          camPointerId.current = e.pointerId;
          lastCamPos.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (camPointerId.current !== e.pointerId) return;
          const dx = e.clientX - lastCamPos.current.x;
          const dy = e.clientY - lastCamPos.current.y;
          lastCamPos.current = { x: e.clientX, y: e.clientY };
          onCameraRotate(dx, dy);
        }}
        onPointerUp={(e) => {
          if (camPointerId.current === e.pointerId) {
            camPointerId.current = null;
          }
        }}
        onPointerCancel={(e) => {
          if (camPointerId.current === e.pointerId) {
            camPointerId.current = null;
          }
        }}
      />

      {/* Left virtual thumbstick */}
      <div
        ref={joyContainerRef}
        className="pointer-events-auto absolute bottom-6 left-6 flex h-28 w-28 touch-none items-center justify-center rounded-full border-2 border-white/25 bg-slate-950/45 sm:bottom-8 sm:left-8"
        onPointerDown={(e) => {
          if (joyPointerId.current !== null) return;
          joyPointerId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateJoystick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (joyPointerId.current !== e.pointerId) return;
          updateJoystick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (joyPointerId.current === e.pointerId) {
            joyPointerId.current = null;
            setKnobOffset({ x: 0, y: 0 });
            onJoystickMove(0, 0);
          }
        }}
        onPointerCancel={(e) => {
          if (joyPointerId.current === e.pointerId) {
            joyPointerId.current = null;
            setKnobOffset({ x: 0, y: 0 });
            onJoystickMove(0, 0);
          }
        }}
      >
        <div
          className="h-11 w-11 rounded-full border border-emerald-300/70 bg-emerald-500/80 shadow-lg"
          style={{
            transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
          }}
        />
      </div>

      {/* Bottom-right Jump or Swim Up / Dive Controls */}
      {isSwimming ? (
        <div className="pointer-events-none absolute bottom-6 right-6 flex flex-col gap-3 sm:bottom-8 sm:right-8">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onAscendChange?.(true);
            }}
            onPointerUp={() => onAscendChange?.(false)}
            onPointerCancel={() => onAscendChange?.(false)}
            onPointerLeave={() => onAscendChange?.(false)}
            className="pointer-events-auto flex h-14 w-14 touch-none flex-col items-center justify-center rounded-full border-2 border-cyan-300/70 bg-cyan-600/85 text-[10px] font-bold tracking-wide text-white shadow-xl active:scale-95"
          >
            <ArrowUp className="h-4 w-4" />
            UP
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onDiveChange?.(true);
            }}
            onPointerUp={() => onDiveChange?.(false)}
            onPointerCancel={() => onDiveChange?.(false)}
            onPointerLeave={() => onDiveChange?.(false)}
            className="pointer-events-auto flex h-14 w-14 touch-none flex-col items-center justify-center rounded-full border-2 border-sky-300/70 bg-sky-700/85 text-[10px] font-bold tracking-wide text-white shadow-xl active:scale-95"
          >
            <ArrowDown className="h-4 w-4" />
            DIVE
          </button>
        </div>
      ) : (
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onJump();
          }}
          className="pointer-events-auto absolute bottom-8 right-6 flex h-16 w-16 touch-none flex-col items-center justify-center rounded-full border-2 border-emerald-300/60 bg-emerald-600/85 text-[10px] font-bold tracking-wide text-white shadow-xl active:scale-95 sm:right-8"
        >
          <ArrowUp className="h-5 w-5" />
          JUMP
        </button>
      )}
    </div>
  );
}
