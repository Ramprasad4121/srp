import { validateAudit } from "./records.js";

export const extensions = ".sol,.rs,.vy,.move,.cairo,.yul";

export async function readSources(selection) {
  const files = Array.from(selection).filter(file =>
    extensions.split(",").some(extension => file.name.toLowerCase().endsWith(extension))
  );
  if (!files.length || files.length > 300) throw new Error("Select between 1 and 300 supported contract files.");
  if (files.reduce((size, file) => size + file.size, 0) > 4 * 1024 * 1024)
    throw new Error("Select at most 4 MiB of source files.");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return Promise.all(files.map(async file => {
    const path = file.webkitRelativePath?.split("/").slice(1).join("/") || file.name;
    const bytes = await file.arrayBuffer();
    let source;
    try { source = decoder.decode(bytes); }
    catch { throw new Error("Expected UTF-8 source in " + path); }
    return { path, source, reviewed: false, note: "" };
  }));
}

// A revision is a new record. The previous snapshot keeps its notes and evidence.
export function prepareRevision(previous, sources) {
  const byPath = new Map(previous.files.map(file => [file.path, file]));
  const counts = { added: 0, changed: 0, unchanged: 0 };
  const files = sources.map(({ path, source }) => {
    const old = byPath.get(path);
    byPath.delete(path);
    if (old?.source === source) {
      counts.unchanged++;
      return { ...old };
    }
    if (old) counts.changed++;
    else counts.added++;
    return { path, source, reviewed: false, note: old?.note ?? "" };
  });
  return { files, ...counts, removed: byPath.size };
}

// Serialize same-record edits across tabs. The version belongs to this browser,
// separately from the optional Git revision supplied by the reviewer.
export function openWorkspace() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("srp.workspace", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("audits", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function allAudits(db) {
  const rows = await new Promise((resolve, reject) => {
    const query = db.transaction("audits").objectStore("audits").getAll();
    query.onerror = () => reject(query.error);
    query.onsuccess = () => resolve(query.result);
  });
  return rows.map(row => ({ ...validateAudit(row), id: row.id, version: row.version, parentId: row.parentId }));
}

export function saveAudit(db, audit, remove = false) {
  const record = {
    ...validateAudit(audit),
    id: audit.id || crypto.getRandomValues(new Uint32Array(4)).join("-"),
    parentId: audit.parentId,
    version: (audit.version ?? 0) + 1
  };
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("audits", "readwrite");
    const store = transaction.objectStore("audits");
    const query = store.get(record.id);
    query.onsuccess = () => {
      if (query.result?.version !== audit.version) {
        reject(new Error("This audit changed in another tab. Copy any unsaved notes and reload this page."));
        transaction.abort();
        return;
      }
      if (remove) store.delete(record.id);
      else store.put(record);
    };
    transaction.oncomplete = () => resolve(record);
    transaction.onabort = () => reject(transaction.error ?? new Error("Could not save this audit."));
  });
}
