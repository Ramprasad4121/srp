import { run } from "./engine.js";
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
  return run("revision", { previous, sources });
}

// Serialize same-record edits across tabs. The version belongs to this browser,
// separately from the optional Git revision supplied by the reviewer.
function openStore(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("audits", {keyPath:"id"});
      if (name === "srp.workspace.2") request.result.createObjectStore("meta");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other SRP tabs and reload."));
  });
}

function read(db,store,operation) {
  return new Promise((resolve,reject)=>{
    const request=operation(db.transaction(store).objectStore(store));
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

// Keep the old database intact for rollback. The migration marker and all
// copied rows commit together. Re-check the marker under the same write lock.
export async function openWorkspace() {
  const db=await openStore("srp.workspace.2");
  if (await read(db,"meta",store=>store.get("initialized"))) return db;
  const old=await openStore("srp.workspace");
  let rows;
  try { rows=await read(old,"audits",store=>store.getAll()); }
  finally { old.close(); }
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(["meta","audits"],"readwrite");
    const meta=tx.objectStore("meta");
    const marker=meta.get("initialized");
    marker.onsuccess=()=>{
      if (marker.result) return;
      const store=tx.objectStore("audits");
      for (const row of rows) store.add(row);
      meta.put(true,"initialized");
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error || new Error("Could not copy earlier reviews."));
  });
  return db;
}

export async function allAudits(db, recovery=[]) {
  const rows=await read(db,"audits",store=>store.getAll());
  const valid=[];
  for (const row of rows) {
    try {
      if (typeof row.id!=="string" || !/^[a-z0-9_-]+$/i.test(row.id)) throw new Error("Invalid local ID");
      valid.push({...validateAudit(row),id:row.id,version:row.version,parentId:row.parentId});
    } catch { recovery.push(row); }
  }
  return valid;
}

function conflict() {
  return new Error("This audit changed in another tab. Copy any unsaved notes and reload this page.");
}

export async function assertCurrent(db, audit) {
  const saved = await read(db, "audits", store => store.get(audit.id));
  if (!saved || saved.version !== audit.version) throw conflict();
}

export function saveAudit(db, audit, { remove = false, parent } = {}) {
  const record = {
    ...validateAudit({...audit,schemaVersion:"srp.review/v2"}),
    id: audit.id || crypto.getRandomValues(new Uint32Array(4)).join("-"),
    parentId: parent?.id ?? audit.parentId,
    version: (audit.version ?? 0) + 1
  };
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("audits", "readwrite");
    const store = transaction.objectStore("audits");
    // Check the source and insert its revision under the same write lock.
    // A fresh import has no source row. add() also protects against ID collisions.
    const source = parent ?? audit;
    transaction.oncomplete = () => resolve(record);
    transaction.onabort = () => reject(transaction.error ?? new Error("Could not save this audit."));
    if (!source.id) {
      store.add(record);
      return;
    }
    const query = store.get(source.id);
    query.onsuccess = () => {
      if (!query.result || query.result.version !== source.version) {
        reject(conflict());
        transaction.abort();
        return;
      }
      if (parent) store.add(record);
      else if (remove) store.delete(record.id);
      else store.put(record);
    };
  });
}
