import { useId } from "react";
import {
  CAMERA_RATES,
  DEFAULT_SETTINGS,
  FRAME_SIZES,
  RANGES,
  useSettings,
  type Mode,
} from "../settings";

const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: "fast", label: "Fast", hint: "Best for live video" },
  { value: "balanced", label: "Balanced", hint: "Good quality and speed" },
  { value: "quality", label: "Quality", hint: "Most precise, slowest" },
];

export function SettingsPage() {
  const { settings, update } = useSettings();

  return (
    <>
      <p className="muted">Changes apply at once and are remembered on this device.</p>

      <fieldset className="panel">
        <legend>Processing mode</legend>
        <div className="choices">
          {MODES.map(({ value, label, hint }) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="mode"
                checked={settings.mode === value}
                onChange={() => update({ mode: value })}
              />
              <span>
                <strong>{label}</strong>
                <small>{hint}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="panel">
        <legend>Fog removal</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.autoStrength}
            onChange={(event) => update({ autoStrength: event.target.checked })}
          />
          Choose the strength automatically
        </label>
        <Slider
          name="omega"
          label="Strength"
          hint="How much of the fog to remove (omega)."
          disabled={settings.autoStrength}
        />
        <Slider
          name="minTransmission"
          label="Noise protection"
          hint="Higher values leave more fog but less noise (minimum transmission)."
        />
        <Slider
          name="darkKernel"
          label="Fog window"
          hint="Size of the area searched for dark pixels, in pixels (dark channel kernel)."
        />
        <Slider
          name="guidedRadius"
          label="Smoothing"
          hint="Reach of the edge-preserving filter, in pixels (guided filter radius)."
        />
      </fieldset>

      <fieldset className="panel">
        <legend>Effects</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.contrast}
            onChange={(event) => update({ contrast: event.target.checked })}
          />
          Raise contrast after fog removal (CLAHE)
        </label>
        <Slider
          name="claheClip"
          label="Contrast limit"
          hint="Higher values show more detail and more noise (clip limit)."
          disabled={!settings.contrast}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={settings.sharpen}
            onChange={(event) => update({ sharpen: event.target.checked })}
          />
          Sharpen lines and shapes after fog removal
        </label>
      </fieldset>

      <fieldset className="panel">
        <legend>Video and camera</legend>
        <label className="field">
          Processing resolution
          <select
            value={settings.frameSize}
            onChange={(event) => update({ frameSize: Number(event.target.value) })}
          >
            {FRAME_SIZES.map((size) => (
              <option key={size} value={size}>
                {size} pixels on the longest side
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Camera frame limit
          <select
            value={settings.cameraFps}
            onChange={(event) => update({ cameraFps: Number(event.target.value) })}
          >
            {CAMERA_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate} frames per second
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      <button type="button" onClick={() => update(DEFAULT_SETTINGS)}>
        Reset to defaults
      </button>
    </>
  );
}

function Slider({
  name,
  label,
  hint,
  disabled,
}: {
  name: keyof typeof RANGES;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  const { settings, update } = useSettings();
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {/* Not an <output>: screen readers would announce every step twice. */}
      <span>{settings[name]}</span>
      <input
        id={id}
        type="range"
        {...RANGES[name]}
        value={settings[name]}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(event) => update({ [name]: Number(event.target.value) })}
      />
      <small id={`${id}-hint`}>{hint}</small>
    </div>
  );
}
