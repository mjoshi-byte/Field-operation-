export class SessionExpired extends Error {}

const CHUNK = 8 * 1024 * 1024;

// Query the storage service after a lost response instead of assuming a chunk was lost.
function putPart(
  url: string,
  range: string,
  body: Blob | null,
  progress: (bytes: number) => void,
) {
  return new Promise<{ status: number; offset: number }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Range", range);
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), 90000);
    };
    xhr.upload.onprogress = (event) => {
      watch();
      progress(event.loaded);
    };
    xhr.onloadend = () => clearTimeout(timer);
    xhr.onerror = xhr.onabort = () => reject(new Error("Network interrupted"));
    xhr.onload = () => {
      const match = /^bytes=0-(\d+)$/.exec(
        xhr.getResponseHeader("Range") ?? "",
      );
      resolve({ status: xhr.status, offset: match ? Number(match[1]) + 1 : 0 });
    };
    watch();
    xhr.send(body);
  });
}

export async function transferParts(
  url: string,
  file: File,
  progress: (p: number) => void,
  resume = false,
) {
  let offset = 0,
    failures = 0;
  let probe = resume;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + CHUNK);
    const range = probe
      ? `bytes */${file.size}`
      : `bytes ${offset}-${end - 1}/${file.size}`;
    const result = await putPart(
      url,
      range,
      probe ? null : file.slice(offset, end),
      (loaded) => progress((offset + loaded) / file.size),
    ).catch(() => null);
    if (result && (result.status === 200 || result.status === 201)) {
      if (!probe && end !== file.size)
        throw new Error("Storage ended the transfer early. Retry the upload.");
      progress(1);
      return;
    }
    if (result?.status === 308) {
      if (
        result.offset < offset ||
        result.offset >= file.size ||
        (!probe && result.offset > end)
      )
        throw new Error("Cannot confirm stored bytes. Retry the upload.");
      if (probe || result.offset > offset) {
        if (result.offset > offset) failures = 0;
        probe = false;
        offset = result.offset;
        progress(offset / file.size);
        continue;
      }
    } else if (
      result &&
      result.status < 500 &&
      ![0, 408, 429].includes(result.status)
    ) {
      if ([404, 410].includes(result.status)) throw new SessionExpired("Upload expired. Retry to start a new transfer.");
      throw new Error(`Upload stopped (${result.status}). Retry the upload.`);
    }
    if (++failures > 3)
      throw new Error("Upload interrupted. Check your connection and retry.");
    probe = true;
    await new Promise((resolve) => setTimeout(resolve, failures * 1000));
  }
}
