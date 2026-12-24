const TOOLS = [
  {
    path: "image",
    title: "Image",
    text: "Clear a foggy photo, compare before and after, and download the result.",
  },
  {
    path: "video",
    title: "Video",
    text: "Clear a whole video and save it as a new file.",
  },
  {
    path: "camera",
    title: "Live Camera",
    text: "See through fog live with your webcam or phone camera.",
  },
];

export function Home() {
  return (
    <>
      <section className="hero">
        <h1>FogFi</h1>
        <p className="subtitle">Real-Time Fog Removal System</p>
        <p>
          Remove fog, haze and mist. Everything is processed on your device, so your
          pictures are never uploaded.
        </p>
      </section>
      <section className="cards" aria-label="Tools">
        {TOOLS.map((tool) => (
          <a key={tool.path} className="panel card" href={`#/${tool.path}`}>
            <h2>{tool.title}</h2>
            <p className="muted">{tool.text}</p>
          </a>
        ))}
      </section>
    </>
  );
}
