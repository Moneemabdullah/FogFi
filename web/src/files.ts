import { useEffect, useRef, useState } from "react";

/** What a screen gets from the app: something to open, and a way to open something else. */
export interface ScreenProps {
  /** The file chosen on another screen, or "camera" to switch the camera on at once. */
  incoming: File | "camera" | null;
  /** Opens the screen that fits the file. */
  open: (file: File) => void;
}

/** Some systems report no type for .mkv and .mov files, so the name counts as well. */
export function isVideo(file: File) {
  return file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name);
}

/**
 * Accepts files dropped anywhere in the window. Otherwise the browser would leave
 * FogFi and open the file if the user misses the marked area.
 *
 * Returns true while files are dragged over the window.
 */
export function useFileDrop(onDrop: (files: FileList) => void) {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onDrop);
  useEffect(() => {
    latest.current = onDrop;
  });

  useEffect(() => {
    // Leaves other drags alone, such as selected text.
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false); // left the window
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      if (event.dataTransfer) latest.current(event.dataTransfer.files);
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("dragleave", leave);
      removeEventListener("drop", drop);
    };
  }, []);

  return dragging;
}
