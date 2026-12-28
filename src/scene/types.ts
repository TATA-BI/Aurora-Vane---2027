export type CameraPresetId = 'hero' | 'rings' | 'closeup' | 'top';

export interface SceneControlState {
  isPlaying: boolean;
  ringTiltDeg: number; // default 45°
  spinSpeed: number; // multiplier 0..4
  precessionEnabled: boolean; // gently rotate the ring tilt axis around the sphere
  activePreset: CameraPresetId;
}

export interface CameraPresetConfig {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const PLANET_RADIUS = 8.0;
export const PLANET_OBLATENESS = 0.94;
export const RING_INNER_RADIUS = 10.1;
export const RING_OUTER_RADIUS = 26.8;

export const CAMERA_PRESETS: CameraPresetConfig[] = [
  {
    id: 'hero',
    label: 'Обзор',
    position: [0, 7.5, 44],
    target: [0, 0.2, 0],
  },
  {
    id: 'rings',
    label: 'Кольца',
    position: [-14, 15.5, 34],
    target: [2, -0.5, 0],
  },
  {
    id: 'closeup',
    label: 'Крупно',
    position: [13.5, 4.2, 22.5],
    target: [4.5, -1.5, 3.0],
  },
  {
    id: 'top',
    label: 'Сверху',
    position: [-18, 41, 18],
    target: [0, 0, 0],
  },
];

export const DEFAULT_CONTROL_STATE: SceneControlState = {
  isPlaying: true,
  ringTiltDeg: 45,
  spinSpeed: 1.0,
  precessionEnabled: false,
  activePreset: 'hero',
};
