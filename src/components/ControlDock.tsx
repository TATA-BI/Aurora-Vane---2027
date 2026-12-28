import { ChevronDown, Orbit, Pause, Play, RotateCcw } from 'lucide-react';
import {
  CAMERA_PRESETS,
  type CameraPresetId,
  type SceneControlState,
} from '../scene/types';

interface ControlDockProps {
  state: SceneControlState;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onTogglePlay: () => void;
  onTiltChange: (deg: number) => void;
  onSpeedChange: (speed: number) => void;
  onTogglePrecession: () => void;
  onSelectPreset: (preset: CameraPresetId) => void;
  onResetView: () => void;
}

export function ControlDock({
  state,
  collapsed,
  onToggleCollapsed,
  onTogglePlay,
  onTiltChange,
  onSpeedChange,
  onTogglePrecession,
  onSelectPreset,
  onResetView,
}: ControlDockProps) {
  if (collapsed) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center px-3">
      {/* Hide button attached cleanly to the top edge */}
      <button
        type="button"
        onClick={onToggleCollapsed}
        className="pointer-events-auto mb-1.5 flex items-center gap-1.5 rounded-full border border-[#ead9c3]/20 bg-[#0d0c0b]/85 px-3.5 py-1 text-xs font-medium tracking-wide text-[#e8d9c5]/90 transition-colors hover:border-[#ead9c3]/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ead9c3]"
        aria-expanded={true}
        title="Скрыть панель (H)"
      >
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Скрыть</span>
      </button>

      {/* Main horizontal bottom dock (no backdrop-blur over WebGL) */}
      <div className="pointer-events-auto w-full max-w-[min(920px,95vw)] rounded-2xl border border-[#ead9c3]/15 bg-[#0c0b0a]/85 px-4 py-3 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          {/* Play / Pause & Reset */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[#ead9c3] px-3.5 text-xs font-semibold text-[#14110f] transition-colors hover:bg-[#f5e7d5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ead9c3] whitespace-nowrap shrink-0"
              aria-label={state.isPlaying ? 'Пауза' : 'Старт'}
            >
              {state.isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              )}
              <span>{state.isPlaying ? 'Пауза' : 'Старт'}</span>
            </button>

            <button
              type="button"
              onClick={onResetView}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#ead9c3]/15 bg-[#181513] text-[#dfd1be] transition-colors hover:border-[#ead9c3]/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ead9c3]"
              title="Сбросить камеру (R)"
              aria-label="Сбросить камеру"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Ring Tilt Slider (default 45°) */}
          <div className="flex min-w-[155px] flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#cbbba8]">
              <label htmlFor="tilt-slider">Наклон колец</label>
              <button
                type="button"
                onClick={() => onTiltChange(45)}
                className="font-mono tabular-nums text-[#f2e5d3] transition-colors hover:text-white"
                title="Вернуть 45°"
              >
                {Math.round(state.ringTiltDeg)}°
              </button>
            </div>
            <input
              id="tilt-slider"
              type="range"
              min={0}
              max={90}
              step={1}
              value={state.ringTiltDeg}
              onChange={(e) => onTiltChange(Number(e.target.value))}
              className="cosmos-slider w-full"
            />
          </div>

          {/* Rotation Speed Slider */}
          <div className="flex min-w-[130px] flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#cbbba8]">
              <label htmlFor="speed-slider">Скорость</label>
              <span className="font-mono tabular-nums text-[#f2e5d3]">
                {state.spinSpeed.toFixed(1)}×
              </span>
            </div>
            <input
              id="speed-slider"
              type="range"
              min={0.1}
              max={3.5}
              step={0.1}
              value={state.spinSpeed}
              onChange={(e) => onSpeedChange(Number(e.target.value))}
              className="cosmos-slider w-full"
            />
          </div>

          {/* Optional Axis Precession Toggle */}
          <button
            type="button"
            onClick={onTogglePrecession}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ead9c3] whitespace-nowrap shrink-0 ${
              state.precessionEnabled
                ? 'border-[#ead9c3]/55 bg-[#ead9c3]/15 text-[#faf1e5]'
                : 'border-[#ead9c3]/15 bg-[#171412] text-[#cab9a5] hover:border-[#ead9c3]/30 hover:text-[#f2e5d3]'
            }`}
            aria-pressed={state.precessionEnabled}
          >
            <Orbit className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Вращение оси</span>
          </button>

          {/* Camera Preset Selector */}
          <div
            className="flex items-center gap-1 rounded-lg bg-[#171412] p-1"
            role="group"
            aria-label="Ракурс камеры"
          >
            {CAMERA_PRESETS.map((preset) => {
              const active = state.activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ead9c3] ${
                    active
                      ? 'bg-[#2e2721] text-[#faf1e5]'
                      : 'text-[#bcae9c] hover:text-[#f2e5d3]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
