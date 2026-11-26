import type { Attachment } from "./types";

export class ApiErr extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiErr(0, "Sem conexão com o servidor.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiErr(res.status, data.error ?? "Erro inesperado.");
  return data as T;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Erro inesperado.");

export function upload(file: File, onProgress: (p: number) => void) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<Attachment>((resolve, reject) => {
    xhr.open("POST", "/api/files");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      try {
        const j = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(j.file);
        else reject(new ApiErr(xhr.status, j.error ?? "Falha no envio."));
      } catch {
        reject(new ApiErr(xhr.status, "Falha no envio."));
      }
    };
    xhr.onerror = () => reject(new ApiErr(0, "Falha de rede durante o envio."));
    xhr.onabort = () => reject(new ApiErr(0, "Envio cancelado."));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}
