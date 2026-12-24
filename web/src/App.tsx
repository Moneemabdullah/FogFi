import { useEffect, useRef, useState, type ComponentType } from "react";
import { About } from "./pages/About";
import { CameraPage } from "./pages/CameraPage";
import { Home } from "./pages/Home";
import { ImagePage } from "./pages/ImagePage";
import { SettingsPage } from "./pages/SettingsPage";
import { VideoPage } from "./pages/VideoPage";
import { SettingsContext, loadSettings, saveSettings, type Settings } from "./settings";

/** The address after # selects the page, so links and the Back button work. */
const PAGES: { path: string; title: string; page: ComponentType }[] = [
  { path: "", title: "Home", page: Home },
  { path: "image", title: "Image", page: ImagePage },
  { path: "video", title: "Video", page: VideoPage },
  { path: "camera", title: "Live Camera", page: CameraPage },
  { path: "settings", title: "Settings", page: SettingsPage },
  { path: "about", title: "About", page: About },
];

function currentPath() {
  return location.hash.replace(/^#\/?/, "");
}

export function App() {
  const [path, setPath] = useState(currentPath);
  const [settings, setSettings] = useState(loadSettings);
  const main = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    const onChange = () => setPath(currentPath());
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);

  useEffect(() => saveSettings(settings), [settings]);

  const { path: active, title, page: Page } = PAGES.find((p) => p.path === path) ?? PAGES[0];

  useEffect(() => {
    document.title = active ? `${title} · FogFi` : "FogFi: Real-Time Fog Removal System";
    // Tells screen-reader and keyboard users that a new page has opened.
    if (!firstRender.current) {
      main.current?.focus();
      scrollTo(0, 0);
    }
    firstRender.current = false;
  }, [active, title]);

  const update = (changes: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...changes }));

  return (
    <SettingsContext value={{ settings, update }}>
      <header>
        <a className="brand" href="#/">
          <img src="/icon.svg" alt="" width="32" height="32" />
          FogFi
        </a>
        <nav aria-label="Main">
          {PAGES.map((page) => (
            <a
              key={page.path}
              href={`#/${page.path}`}
              aria-current={page.path === active ? "page" : undefined}
            >
              {page.title}
            </a>
          ))}
        </nav>
      </header>
      <main ref={main} tabIndex={-1}>
        <Page />
      </main>
    </SettingsContext>
  );
}
