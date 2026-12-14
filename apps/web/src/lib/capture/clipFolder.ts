type FolderPicker = {
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

// Keep the handle in the capture desk only. Never persist a path or permission.
const device = globalThis as typeof globalThis & FolderPicker;
export function canChooseFolder() {
  return typeof device.showDirectoryPicker === 'function';
}
export async function chooseClipFolder() {
  return device.showDirectoryPicker!({ mode: 'readwrite' });
}

export async function writeClip(folder: FileSystemDirectoryHandle, video: Blob, startedAt: number) {
  const extension = video.type.includes('mp4') ? 'mp4' : 'webm';
  const stamp = new Date(startedAt).toISOString().replaceAll(':', '-');
  const name = `nemesis-${stamp}-${crypto.randomUUID()}.${extension}`;
  const file = await folder.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(video);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  // Review the file from disk, so saved clips no longer consume the rolling budget.
  const saved = await file.getFile();
  if (saved.size !== video.size) throw new Error('Incomplete clip');
  return saved;
}
