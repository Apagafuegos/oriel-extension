import type { ClipboardAnswer, ClipboardRequest } from "@/src/vault/clipboard-device.ts";

// The hidden document never has focus, so `execCommand` does the work instead of `navigator.clipboard`.
const buffer = document.querySelector<HTMLTextAreaElement>("#buffer");

function write(text: string): boolean {
  if (buffer === null) return false;
  buffer.value = text;
  buffer.select();
  const ok = document.execCommand("copy");
  buffer.value = "";
  return ok;
}

function read(): string | null {
  if (buffer === null) return null;
  buffer.value = "";
  buffer.focus();
  const ok = document.execCommand("paste");
  const text = buffer.value;
  buffer.value = "";
  return ok ? text : null;
}

function answer(request: ClipboardRequest): ClipboardAnswer {
  if (request.action === "write")
    return write(request.text) ? { ok: true, text: "" } : { ok: false };
  const text = read();
  return text === null ? { ok: false } : { ok: true, text };
}

navigator.serviceWorker.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (port === undefined) return;
  port.postMessage(answer(event.data as ClipboardRequest));
});
navigator.serviceWorker.startMessages();
