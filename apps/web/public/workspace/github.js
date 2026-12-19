import { networks } from "./records.js";
import { extensions } from "./reviews.js";
import { icon } from "./icons.js";

const supported = extensions.split(",");
const sha = /^[0-9a-f]{40}$/;
const repositoryName = /^[a-z0-9-]+\/(?!\.{1,2}$)[a-z0-9._-]+$/i;
const folderFallback = "Try again later or import a local folder.";

function parsePull(input) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)(?:\/files)?\/?(?:[?#].*)?$/i.exec(input.trim());
  if (!match || !repositoryName.test(match[1]) || !Number.isSafeInteger(Number(match[2])))
    throw new Error("Enter a public pull request URL like https://github.com/owner/project/pull/42.");
  return { repository: match[1], pr: Number(match[2]) };
}

// Even users who are signed into GitHub only read public data here.
async function request(url, signal, json = true) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(30000);
  try {
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (response.status === 429 || response.status === 403)
      throw new Error("GitHub limited or denied this request. " + folderFallback);
    if (response.status === 404)
      throw new Error("GitHub could not find a public PR, commit or file. Check the link or import a local folder.");
    if (!response.ok) throw new Error("GitHub returned HTTP " + response.status + ". " + folderFallback);
    return json ? await response.json() : new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted) throw new Error("GitHub timed out. " + folderFallback);
    if (error instanceof TypeError || error instanceof SyntaxError)
      throw new Error("Could not read GitHub data. " + folderFallback);
    throw error;
  }
}

function api(repository, path, signal) {
  return request(`https://api.github.com/repos/${repository}/${path}`, signal);
}

async function resolvePull({ repository, pr }, signal) {
  const { base, head, number } = await api(repository, "pulls/" + pr, signal);
  const valid = side => side?.repo?.private === false && repositoryName.test(side.repo.full_name) && sha.test(side.sha);
  if (number !== pr || !valid(base) || !valid(head) || base.repo.full_name.toLowerCase() !== repository.toLowerCase())
    throw new Error("Both sides of the pull request must be available in public repositories.");
  return { repository: base.repo.full_name, headRepository: head.repo.full_name, pr, base: base.sha, head: head.sha };
}

// Recursive trees are not paginated. Reject truncated inventories before showing any counts.
async function tree(repository, commit, signal) {
  const data = await api(repository, "git/trees/" + commit + "?recursive=1", signal);
  if (data.truncated !== false || !Array.isArray(data.tree))
    throw new Error("GitHub returned an incomplete file tree. Import a local source folder instead.");
  const paths = new Set();
  const files = [];
  for (const item of data.tree) {
    const path = item?.path;
    if (typeof path !== "string" || paths.has(path) || path.split("/").some(part => !part || part === "." || part === ".."))
      throw new Error("Invalid or duplicate path in the GitHub tree.");
    paths.add(path);
    if (item.type === "tree") continue;
    let reason = "";
    if (item.type === "commit") reason = "Submodule";
    else if (item.mode === "120000") reason = "Symbolic link";
    else if (item.type !== "blob" || !["100644", "100755"].includes(item.mode)) reason = "Unsupported file mode";
    else if (!supported.some(ext => path.toLowerCase().endsWith(ext))) reason = "Unsupported extension";
    else if (path.length > 4096 || /[:\\]/.test(path) || Array.from(path).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)) reason = "Unsupported path";
    else if (!sha.test(item.sha) || !Number.isSafeInteger(item.size) || item.size < 0)
      throw new Error("Missing size or blob ID for " + path + ".");
    files.push({ path, size: item.size, sha: item.sha, reason });
  }
  return files.sort((a, b) => a.path < b.path ? -1 : 1);
}

function overLimit(count, bytes) {
  return count > 300 || bytes > 4 * 1024 * 1024;
}

// Count supported files once per ancestor, including the repository root.
// Calling scopePull for every option would scan both trees for every folder.
function folderTotals(files) {
  const totals = new Map([["", { count: 0, bytes: 0 }]]);
  for (const { path, size, reason } of files) {
    if (reason) continue;
    for (let i = 0; i >= 0; i = path.indexOf("/", i + 1)) {
      const root = path.slice(0, i);
      if (!totals.has(root)) totals.set(root, { count: 0, bytes: 0 });
      const folder = totals.get(root);
      folder.count++;
      folder.bytes += size;
    }
  }
  return totals;
}

function folderLabel(path, head, base) {
  const limit = overLimit(head.count, head.bytes) || (base && overLimit(base.count, base.bytes));
  const count = head.count === 1 ? "1 file" : head.count + " files";
  const baseCount = base?.count ?? 0;
  const compared = head.count === baseCount ? "" : " · " + baseCount + " in base";
  return (path || "Entire repository") + " · " + count + compared + (limit ? " · Over limit" : "");
}

export async function previewPull(url, signal) {
  const origin = await resolvePull(parsePull(url), signal);
  const { repository, headRepository, base, head } = origin;
  // The comparison's first page includes file patches. A later page still gives the
  // merge base, which is all we need. Never infer scope from the changed-file list.
  const comparison = await api(repository, `compare/${base}...${head}?per_page=1&page=2`, signal);
  const mergeBase = comparison.merge_base_commit?.sha;
  if (!sha.test(mergeBase)) throw new Error("GitHub could not provide a merge base. " + folderFallback);
  const headFiles = await tree(headRepository, head, signal);
  const baseFiles = head === mergeBase ? headFiles : await tree(repository, mergeBase, signal);
  const heads = folderTotals(headFiles);
  const bases = headFiles === baseFiles ? heads : folderTotals(baseFiles);
  const roots = Array.from(heads.keys()).sort();
  const labels = Object.fromEntries(roots.map(path => [path, folderLabel(path, heads.get(path), bases.get(path))]));
  return { origin: { ...origin, mergeBase }, headFiles, baseFiles, roots, labels };
}

function select(entries, root) {
  const files = [], omitted = [];
  let bytes = 0;
  for (const item of entries) {
    if (root && !item.path.startsWith(root + "/")) omitted.push({ path: item.path, reason: "Outside scope" });
    else if (item.reason) omitted.push(item);
    else {
      files.push(item);
      bytes += item.size;
    }
  }
  return { files, omitted, bytes };
}

export function scopePull(preview, root) {
  const head = select(preview.headFiles, root);
  const base = select(preview.baseFiles, root);
  let error = "";
  if (!head.files.length) error = "The PR head contains no supported files in this folder.";
  else if ([head, base].some(side => overLimit(side.files.length, side.bytes)))
    error = "Select a smaller folder. Each side supports up to 300 files and 4 MiB.";
  return { head, base, error };
}

async function readBlob({ repository, commit, file }, signal) {
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  const bytes = await request(`https://raw.githubusercontent.com/${repository}/${commit}/${path}`, signal, false);
  if (bytes.length !== file.size) throw new Error("The byte count differs from GitHub's tree for " + file.path + ".");
  // Git object identity includes the type and size prefix. This checks raw transport
  // against the pinned tree. Portable SRP review digests are computed separately.
  const blob = await new Blob(["blob " + bytes.length + "\0", bytes]).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", blob));
  if (Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") !== file.sha)
    throw new Error("GitHub returned a different blob for " + file.path + ". Preview again.");
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("Expected UTF-8 source in " + file.path + ".");
  }
}

export async function loadPull(preview, root, signal, progress = () => {}) {
  const { head, base, error } = scopePull(preview, root);
  if (error) throw new Error(error);
  const origin = { ...preview.origin, root, excluded: head.omitted.length };
  const jobs = new Map();
  for (const [side, repository, commit] of [
    [base, origin.repository, origin.mergeBase], [head, origin.headRepository, origin.head]
  ]) {
    for (const file of side.files) jobs.set(file.sha, { repository, commit, file });
  }
  const contents = new Map();
  const queue = jobs.values();
  const stop = new AbortController();
  const active = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  async function worker() {
    for (const job of queue) {
      const text = await readBlob(job, active);
      active.throwIfAborted();
      contents.set(job.file.sha, text);
      progress(contents.size, jobs.size);
    }
  }
  try {
    await Promise.all(Array.from({length: Math.min(jobs.size, 4)}, worker));
  } catch (problem) {
    stop.abort();
    throw problem;
  }
  const latest = await resolvePull(origin, signal);
  signal?.throwIfAborted();
  if (Object.entries(latest).some(([key, value]) => origin[key] !== value))
    throw new Error("The pull request changed during import. Preview again to review its new commits.");
  const materialize = side => side.files.map(({ path, sha }) =>
    ({ path, source: contents.get(sha), reviewed: false, note: "" }));
  return { origin, revision: origin.head, files: materialize(head), baseFiles: materialize(base) };
}

function inventory(panel, side, label) {
  panel.innerHTML = `<summary></summary>
    <div class="gh-list" tabindex="0"><pre></pre></div>
    <div class="gh-pages"><button type="button" class="btn">Previous</button><small></small><button type="button" class="btn">Next</button></div>`;
  const { files, omitted, bytes } = side;
  panel.querySelector("summary").textContent =
    `${label} · ${files.length} included · ${omitted.length} excluded · ${(bytes / 1024).toFixed(1)} KiB`;
  const total = files.length + omitted.length;
  const [prev, next] = panel.querySelectorAll("button");
  const list = panel.querySelector(".gh-list");
  const perPage = 50;
  const show = offset => {
    const lines = [];
    for (let i = offset; i < Math.min(total, offset + perPage); i++) {
      const item = files[i] ?? omitted[i - files.length];
      lines.push((item.reason || "Included") + "  ·  " + item.path);
    }
    list.querySelector("pre").textContent = lines.join("\n") || "No files";
    list.scrollTop = 0;
    panel.querySelector("small").textContent = `${offset + 1} to ${offset + lines.length} of ${total}`;
    prev.disabled = offset === 0;
    next.disabled = offset + perPage >= total;
    prev.onclick = () => show(offset - perPage);
    next.onclick = () => show(offset + perPage);
  };
  panel.querySelector(".gh-pages").hidden = total <= perPage;
  show(0);
}

export function openGithub({ dialog, previous, accept }) {
  dialog.innerHTML = `<form class="gh-import">
    <div class="spread"><h2 id="dialog-title">Import pull request</h2>
      <button type="button" id="gh-close" aria-label="Close">${icon("close", 22)}</button></div>
    <label>Public GitHub pull request<input id="gh-url" type="url" required autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repo/pull/42"></label>
    <small>Your browser contacts GitHub to preview commits and file paths. Import downloads the selected source from GitHub into this browser. Use a local folder for private projects.</small>
    <div id="gh-fields" hidden>
      <div class="two"><label>Project name<input id="gh-name" required maxlength="90" disabled></label>
        <label>Network<select id="gh-network"></select></label></div>
      <label>Source folder<select id="gh-root"></select></label>
      <label>Build context (optional)<input id="gh-build" maxlength="128" placeholder="Compiler and configuration"></label>
      <p id="gh-commits"></p>
      <details id="gh-head"></details>
      <details id="gh-base"></details>
    </div>
    <p id="gh-status" role="status"></p>
    <p class="error" role="alert"></p>
    <div class="actions foot">
      <button type="button" class="btn" id="gh-cancel">Cancel</button>
      <button type="button" class="btn" id="gh-back" hidden>Change PR</button>
      <button class="btn primary">Preview scope</button>
    </div>
  </form>`;
  const form = dialog.querySelector(".gh-import");
  const find = id => form.querySelector("#gh-" + id);
  const url = find("url"), name = find("name"), network = find("network"), root = find("root");
  const submit = form.querySelector(".primary");
  const error = form.querySelector(".error");
  const status = find("status");
  const controller = new AbortController();
  const signal = controller.signal;
  const prior = previous?.origin;
  if (prior?.repository && prior.pr) url.value = `https://github.com/${prior.repository}/pull/${prior.pr}`;
  for (const value of networks) network.add(new Option(value, value));
  network.value = previous?.network || networks[0];
  find("build").value = previous?.build || "";
  let preview;
  const live = () => dialog.open && form.isConnected && !signal.aborted;
  // A queued close event can belong to a previous use of this shared dialog.
  dialog.addEventListener("close", () => {
    if (!dialog.open || !form.isConnected) controller.abort();
  }, { signal });
  find("close").onclick = find("cancel").onclick = () => {
    controller.abort();
    dialog.close();
  };
  function showScope() {
    const selected = scopePull(preview, root.value);
    inventory(find("head"), selected.head, "PR head");
    inventory(find("base"), selected.base, "Merge base");
    error.textContent = selected.error;
    submit.disabled = !!selected.error;
  }
  root.onchange = () => { status.textContent = ""; showScope(); };
  function reset() {
    preview = undefined;
    find("fields").hidden = find("back").hidden = name.disabled = true;
    url.readOnly = submit.disabled = false;
    submit.textContent = "Preview scope";
    status.textContent = error.textContent = "";
    url.focus();
  }
  find("back").onclick = reset;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || !live()) return;
    submit.disabled = find("back").disabled = root.disabled = network.disabled = true;
    url.readOnly = name.readOnly = find("build").readOnly = true;
    error.textContent = "";
    try {
      if (!preview) {
        status.textContent = "Reading commits and file lists…";
        const result = await previewPull(url.value, signal);
        if (!live()) return;
        preview = result;
        const { repository, headRepository, pr, head, base, mergeBase } = result.origin;
        find("commits").textContent = [
          `Head · ${headRepository} @ ${head}`, `Base · ${repository} @ ${base}`, `Merge base · ${mergeBase}`
        ].join("\n");
        name.value = previous?.name || `${repository.split("/")[1]} #${pr}`.slice(0, 90);
        const choices = document.createDocumentFragment();
        for (const path of result.roots) choices.append(new Option(result.labels[path], path));
        root.replaceChildren(choices);
        find("fields").hidden = find("back").hidden = name.disabled = false;
        submit.textContent = "Import snapshot";
        if (prior?.root && !result.roots.includes(prior.root)) {
          root.add(new Option("Select a new folder", "-/"), 0);
          root.value = "-/";
          status.textContent = "Your previous folder is missing. Choose a new scope to continue.";
        } else {
          root.value = prior?.root || "";
          status.textContent = "";
        }
        showScope();
      } else {
        status.textContent = "Fetching pinned files…";
        const data = await loadPull(preview, root.value, signal, (done, total) => {
          status.textContent = done < total ? `Loaded ${done} of ${total} unique files` : "Checking the latest PR commits…";
        });
        if (!live()) return;
        status.textContent = "Saving snapshot…";
        await accept({ ...data, name: name.value.trim(), network: network.value, build: find("build").value.trim() });
        if (live()) dialog.close();
      }
    } catch (problem) {
      if (!live()) return;
      reset();
      error.textContent = problem.message;
    } finally {
      if (live()) {
        find("back").disabled = root.disabled = network.disabled = name.readOnly = find("build").readOnly = false;
        url.readOnly = !!preview;
        if (preview) root.focus();
        else submit.disabled = false;
      }
    }
  };
  if (!dialog.open) dialog.showModal();
  url.focus();
}
