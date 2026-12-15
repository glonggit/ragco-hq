"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import { prepareLogoUpload, saveSupplierLogo } from "../actions";

/** Shrinks a logo to at most 640 × 240 and saves it as PNG, keeping transparency. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 640 / bitmap.width, 240 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't read that image."))), "image/png"),
  );
}

/** Ragco admins: upload, replace or remove a supplier's logo. */
export function LogoControls({
  supplierId,
  supplierName,
  hasUploadedLogo,
}: {
  supplierId: string;
  supplierName: string;
  hasUploadedLogo: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(file: File) {
    setMessage(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMessage({ ok: false, text: "Use a PNG, JPG or WebP image. For other formats (SVG, PDF, AI), save it as PNG first." });
      return;
    }
    setBusy(true);
    try {
      const blob = await shrink(file);
      const prepared = await prepareLogoUpload(supplierId, "image/png", blob.size);
      if (!prepared.ok) throw new Error(prepared.error);
      const { error } = await createClient()
        .storage.from(prepared.bucket)
        .uploadToSignedUrl(prepared.path, prepared.token, blob, { contentType: "image/png" });
      if (error) throw new Error(error.message);
      const saved = await saveSupplierLogo(supplierId, prepared.publishId);
      if (!saved.ok) throw new Error(saved.error);
      setMessage({ ok: true, text: "Logo updated." });
      router.refresh();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Upload failed." });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    if (!confirm(`Remove the uploaded logo for ${supplierName}?`)) return;
    setBusy(true);
    const saved = await saveSupplierLogo(supplierId, null);
    setBusy(false);
    setMessage(saved.ok ? { ok: true, text: "Uploaded logo removed." } : { ok: false, text: saved.error });
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-3 text-sm">
      {message ? (
        <span role="status" className={message.ok ? "font-semibold text-green-800" : "font-semibold text-red-800"}>
          {message.text}
        </span>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
      />
      <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Working…" : "Upload logo"}
      </button>
      {hasUploadedLogo ? (
        <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={remove}>
          Remove uploaded logo
        </button>
      ) : null}
    </div>
  );
}
