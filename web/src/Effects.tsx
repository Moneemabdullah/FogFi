import { useSettings } from "./settings";

const EFFECTS = [
  { key: "contrast", name: "Contrast" },
  { key: "sharpen", name: "Sharpen" },
] as const;

/** Buttons that add something to the picture after the fog is removed. */
export function Effects() {
  const { settings, update } = useSettings();
  return (
    <div className="effects" role="group" aria-label="Add effects">
      <span aria-hidden="true">Effects</span>
      {EFFECTS.map(({ key, name }) => (
        <button
          key={key}
          type="button"
          aria-pressed={settings[key]}
          onClick={() => update({ [key]: !settings[key] })}
        >
          <span aria-hidden="true">{settings[key] ? "✓" : "+"}</span> {name}
        </button>
      ))}
    </div>
  );
}
