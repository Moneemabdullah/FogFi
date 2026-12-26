import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { SidePanel } from "./SidePanel";
import { isVideo, type ScreenProps } from "./files";
import { About } from "./pages/About";
import { CameraPage } from "./pages/CameraPage";
import { ImagePage } from "./pages/ImagePage";
import { SettingsPage } from "./pages/SettingsPage";
import { StartPage } from "./pages/StartPage";
import { VideoPage } from "./pages/VideoPage";
import { SettingsContext, loadSettings, saveSettings, type Settings } from "./settings";

/** The address after # selects the screen, so the Back button works. */
const SCREENS: Record<string, { title: string; screen: ComponentType<ScreenProps> }> = {
  image: { title: "Image", screen: ImagePage },
  video: { title: "Video", screen: VideoPage },
  camera: { title: "Live Camera", screen: CameraPage },
};

/** They open beside a screen, so nobody loses a picture by changing a setting. */
const PANELS = {
  settings: { title: "Settings", content: SettingsPage },
  about: { title: "About", content: About },
};
type PanelName = keyof typeof PANELS;

/** The title that search engines show, from index.html. */
const START_TITLE = document.title;

const currentPath = () => location.hash.replace(/^#\/?/, "");
/** Settings and About were pages once, so their old addresses still work. */
const panelAt = (path: string) => (path in PANELS ? (path as PanelName) : null);

export function App() {
  const [path, setPath] = useState(currentPath);
  const [panel, setPanel] = useState<PanelName | null>(() => panelAt(currentPath()));
  const [incoming, setIncoming] = useState<ScreenProps["incoming"]>(null);
  const [settings, setSettings] = useState(loadSettings);
  const main = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const closePanel = useCallback(() => setPanel(null), []);

  const active = Object.hasOwn(SCREENS, path) ? path : "";
  const { title, screen: Screen } = SCREENS[active] ?? { title: "", screen: null };

  useEffect(() => {
    const onChange = () => {
      const next = currentPath();
      setPath(next);
      setPanel(panelAt(next));
      // Going back and forward must not switch the camera on by itself.
      if (!Object.hasOwn(SCREENS, next)) setIncoming(null);
    };
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);

  useEffect(() => saveSettings(settings), [settings]);

  useEffect(() => {
    document.title = active ? `${title} · FogFi` : START_TITLE;
    // Tells screen-reader and keyboard users that a new screen has opened.
    if (!firstRender.current) {
      main.current?.focus();
    }
    firstRender.current = false;
  }, [active, title]);

  const update = (changes: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...changes }));

  function open(file: File) {
    setIncoming(file);
    location.hash = isVideo(file) ? "#/video" : "#/image";
  }

  function openCamera() {
    setIncoming("camera");
    location.hash = "#/camera";
  }

  const PanelContent = panel && PANELS[panel].content;
  return (
    <SettingsContext value={{ settings, update }}>
      <header>
        <a className="brand" href="#/">
          <img src="/icon.svg" alt="" width="32" height="32" />
          FogFi
        </a>
        <div className="header-actions">
          {active && <a href="#/">Start over</a>}
          {(Object.keys(PANELS) as PanelName[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-expanded={panel === name}
              onClick={() => setPanel(panel === name ? null : name)}
            >
              {PANELS[name].title}
            </button>
          ))}
        </div>
      </header>
      <div className={panel ? "layout with-panel" : "layout"}>
        <main ref={main} tabIndex={-1}>
          {Screen ? (
            <Screen incoming={incoming} open={open} />
          ) : (
            <StartPage open={open} openCamera={openCamera} />
          )}
        </main>
        {panel && PanelContent && (
          <SidePanel key={panel} title={PANELS[panel].title} onClose={closePanel}>
            <PanelContent />
          </SidePanel>
        )}
      </div>
    </SettingsContext>
  );
}
