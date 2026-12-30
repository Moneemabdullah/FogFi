import { createContext, useContext } from "react";

export type Mode = "fast" | "balanced" | "quality";

/** Everything the user can adjust. Saved in the browser. */
export interface Settings {
  mode: Mode;
  /** Share of the fog to remove, 0 to 1. */
  omega: number;
  /** true = the engine chooses the share from the amount of fog, and ignores `omega`. */
  autoStrength: boolean;
  /** Lowest transmission used, above 0 and at most 1. */
  minTransmission: number;
  /** Width of the dark channel window in pixels, odd. */
  darkKernel: number;
  /** Reach of the guided filter in pixels. */
  guidedRadius: number;
  /** Effect after the fog removal: raises the contrast with CLAHE. */
  contrast: boolean;
  /** Contrast limit of CLAHE, at least 1. */
  claheClip: number;
  /** Effect after the fog removal: strengthens lines and shapes. */
  sharpen: boolean;
  /** Longest side of processed video and camera frames, in pixels. */
  frameSize: number;
  /** Most camera frames to process per second. */
  cameraFps: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  mode: "balanced",
  omega: 0.85,
  autoStrength: false,
  minTransmission: 0.25,
  darkKernel: 15,
  guidedRadius: 60,
  contrast: false,
  claheClip: 2,
  sharpen: false,
  frameSize: 640,
  cameraFps: 15,
};

export const FRAME_SIZES = [320, 480, 640, 960, 1280];
export const CAMERA_RATES = [5, 10, 15, 24, 30];

/** Allowed range and step of every setting that has a slider. */
export const RANGES = {
  omega: { min: 0, max: 1, step: 0.05 },
  minTransmission: { min: 0.05, max: 1, step: 0.05 },
  darkKernel: { min: 3, max: 61, step: 2 },
  guidedRadius: { min: 5, max: 150, step: 5 },
  claheClip: { min: 1, max: 5, step: 0.25 },
} as const;

const STORAGE_KEY = "fogfi-settings";

/**
 * Reads saved settings. Values that are missing or no longer allowed, for
 * example from an older version of FogFi, are replaced by the default.
 */
export function loadSettings(): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  let saved: Partial<Record<keyof Settings, unknown>>;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return settings; // damaged data, or storage is blocked
  }
  if (saved.mode === "fast" || saved.mode === "balanced" || saved.mode === "quality") {
    settings.mode = saved.mode;
  }
  if (typeof saved.autoStrength === "boolean") settings.autoStrength = saved.autoStrength;
  if (typeof saved.contrast === "boolean") settings.contrast = saved.contrast;
  if (typeof saved.sharpen === "boolean") settings.sharpen = saved.sharpen;
  for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
    const value = saved[key];
    const { min, max } = RANGES[key];
    if (typeof value === "number" && value >= min && value <= max) {
      settings[key] = value;
    }
  }
  if (settings.darkKernel % 2 !== 1) settings.darkKernel = DEFAULT_SETTINGS.darkKernel;
  if (FRAME_SIZES.includes(saved.frameSize as number)) {
    settings.frameSize = saved.frameSize as number;
  }
  if (CAMERA_RATES.includes(saved.cameraFps as number)) {
    settings.cameraFps = saved.cameraFps as number;
  }
  return settings;
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage is blocked or full. The settings still apply until the page closes.
  }
}

interface SettingsContextValue {
  settings: Settings;
  update: (changes: Partial<Settings>) => void;
}

export const SettingsContext = createContext<SettingsContextValue | null>(null);

/** Gives any component the current settings and a function to change them. */
export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useSettings needs a SettingsContext around it");
  return value;
}
