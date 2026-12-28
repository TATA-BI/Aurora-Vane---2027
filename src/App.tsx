/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlDock } from './components/ControlDock';
import { PlanetScene } from './scene/PlanetScene';
import {
  type CameraPresetId,
  DEFAULT_CONTROL_STATE,
  type SceneControlState,
} from './scene/types';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<PlanetScene | null>(null);
  const [state, setState] = useState<SceneControlState>(DEFAULT_CONTROL_STATE);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Mount Three.js scene once inside isolated container ref
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const scene = new PlanetScene(container, DEFAULT_CONTROL_STATE);
      sceneRef.current = scene;
      return () => {
        scene.dispose();
        sceneRef.current = null;
      };
    } catch (err) {
      console.error('Failed to initialize 3D scene:', err);
      setWebglError('Не удалось запустить 3D-графику (WebGL) в этом браузере.');
      return undefined;
    }
  }, []);

  // Push control state updates into the live scene without re-mounting
  useEffect(() => {
    sceneRef.current?.updateState(state);
  }, [state]);

  const handleTogglePlay = useCallback(() => {
    setState((prev) => ({ ...prev, isPlaying: !prev.isPlaying }));
  }, []);

  const handleTiltChange = useCallback((ringTiltDeg: number) => {
    setState((prev) => ({ ...prev, ringTiltDeg }));
  }, []);

  const handleSpeedChange = useCallback((spinSpeed: number) => {
    setState((prev) => ({ ...prev, spinSpeed }));
  }, []);

  const handleTogglePrecession = useCallback(() => {
    setState((prev) => ({ ...prev, precessionEnabled: !prev.precessionEnabled }));
  }, []);

  const handleSelectPreset = useCallback((activePreset: CameraPresetId) => {
    setState((prev) => ({ ...prev, activePreset }));
    sceneRef.current?.setCameraPreset(activePreset);
  }, []);

  const handleResetView = useCallback(() => {
    setState((prev) => ({
      ...prev,
      activePreset: 'hero',
      ringTiltDeg: 45,
      precessionEnabled: false,
    }));
    sceneRef.current?.resetView();
  }, []);

  // Helpful keyboard shortcuts: Space = Play/Pause, H = Hide/Show dock, R = Reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') {
        setDockCollapsed((c) => !c);
      } else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') {
        handleResetView();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleResetView]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#030305] select-none">
      {/* Dedicated WebGL container isolated from React HUD siblings */}
      <div
        ref={mountRef}
        onDoubleClick={() => {
          if (dockCollapsed) setDockCollapsed(false);
        }}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        aria-label="Интерактивная 3D-планета с вращающимися кольцами"
      />

      {/* Minimal top-left title matching the calm, refined reference composition */}
      <header className="pointer-events-none fixed left-7 top-7 z-10 sm:left-11 sm:top-9">
        <h1 className="font-display text-[clamp(1.65rem,3.4vw,2.75rem)] font-light tracking-[-0.01em] text-[#e9e3db]/85">
          Aurora Vane 2027
        </h1>
        <p className="mt-1 font-display text-[13px] font-light tracking-[0.06em] text-[#e6ddd2]/60 sm:text-sm">
          Creative Technologist • AI Automation &amp; 3D Web
        </p>
      </header>

      {/* Graceful fallback if WebGL is unavailable */}
      {webglError && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#060607] p-6 text-center">
          <div className="max-w-md rounded-2xl border border-[#ead9c3]/20 bg-[#12100e] p-6">
            <h2 className="font-display text-xl font-normal text-[#f2e5d3]">
              Aurora Vane 2027
            </h2>
            <p className="mt-2 text-sm text-[#c4b4a2]">{webglError}</p>
          </div>
        </div>
      )}

      {/* Sleek collapsible bottom control dock */}
      {!webglError && (
        <ControlDock
          state={state}
          collapsed={dockCollapsed}
          onToggleCollapsed={() => setDockCollapsed((c) => !c)}
          onTogglePlay={handleTogglePlay}
          onTiltChange={handleTiltChange}
          onSpeedChange={handleSpeedChange}
          onTogglePrecession={handleTogglePrecession}
          onSelectPreset={handleSelectPreset}
          onResetView={handleResetView}
        />
      )}
    </main>
  );
}
