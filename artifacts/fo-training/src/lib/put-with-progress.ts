export function putWithProgress(url: string, file: File, onProgress: (p: number) => void, idleMs?: number) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      if (!idleMs) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        reject(new Error("Upload stalled. Check your connection and retry."));
        xhr.abort();
      }, idleMs);
    };
    xhr.upload.onprogress = e => {
      watch();
      if (e.lengthComputable && e.total) onProgress(e.loaded / e.total);
    };
    xhr.onloadend = () => clearTimeout(timer);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("Network error during upload. Check your connection and retry."));
    xhr.onabort = () => reject(new Error("Upload interrupted. Please retry."));
    xhr.send(file);
    watch();
  });
}
