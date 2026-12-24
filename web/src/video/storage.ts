import { BufferTarget, StreamTarget, type Target } from "mediabunny";
import type { SavedVideo } from "./types";

// The result is written to the browser's private file storage on the disk, so that
// a long video does not fill the memory. Browsers without it (or in some private
// windows) keep the result in memory instead.

const PREFIX = "fogfi-video-";

export interface OutputStore {
  target: Target;
  /** Call after the output is finalized. */
  save: (extension: SavedVideo["extension"], complete: boolean) => Promise<SavedVideo>;
  discard: () => void;
}

export function canStoreOnDisk() {
  return (
    "storage" in navigator &&
    "getDirectory" in navigator.storage &&
    "locks" in navigator &&
    typeof FileSystemFileHandle !== "undefined" &&
    "createWritable" in FileSystemFileHandle.prototype
  );
}

export async function createStore(): Promise<OutputStore> {
  if (canStoreOnDisk()) {
    try {
      return await createDiskStore();
    } catch {
      // Storage is blocked, for example in a private window.
    }
  }
  const target = new BufferTarget();
  return {
    target,
    save: async (extension, complete) => ({
      blob: new Blob([target.buffer!], { type: `video/${extension}` }),
      extension,
      complete,
      release: () => {},
    }),
    discard: () => {},
  };
}

async function createDiskStore(): Promise<OutputStore> {
  const folder = await navigator.storage.getDirectory();
  await deleteLeftovers(folder);
  const name = PREFIX + crypto.randomUUID();
  const unlock = await lock(name);
  const discard = () => {
    folder
      .removeEntry(name)
      .catch(() => {}) // deleteLeftovers tries again next time
      .finally(unlock);
  };
  try {
    const handle = await folder.getFileHandle(name, { create: true });
    // Collecting small writes into large blocks is much faster.
    const target = new StreamTarget(await handle.createWritable(), { chunked: true });
    return {
      target,
      save: async (extension, complete) => {
        const file = await handle.getFile();
        const blob = file.slice(0, file.size, `video/${extension}`);
        return { blob, extension, complete, release: discard };
      },
      discard,
    };
  } catch (error) {
    discard();
    throw error;
  }
}

/** Deletes results of tabs that were closed. The browser frees the lock of a closed tab. */
async function deleteLeftovers(folder: FileSystemDirectoryHandle) {
  for await (const name of folder.keys()) {
    if (!name.startsWith(PREFIX)) continue;
    // Chrome writes to a second file with this ending until the result is complete.
    const owner = name.replace(/\.crswap$/, "");
    await navigator.locks.request(owner, { ifAvailable: true }, async (free) => {
      if (free) await folder.removeEntry(name).catch(() => {});
    });
  }
}

/** Marks a file as in use until the returned function is called. */
function lock(name: string) {
  return new Promise<() => void>((resolve, reject) => {
    navigator.locks
      .request(name, () => new Promise<void>((unlock) => resolve(unlock)))
      .catch(reject);
  });
}
