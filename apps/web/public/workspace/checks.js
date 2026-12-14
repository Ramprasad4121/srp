// Install the handler before loading WebAssembly so a cold start cannot lose the initial message.
// No files or notes are passed into the reference checks.
self.onmessage = async event => {
  try {
    const { run } = await import("./engine.js");
    const result = event.data.action === "diff" ? run("diff",event.data.value) : event.data.action === "sarif"
      ? run("sarif", event.data.value)
      : run("verify", new Date().toISOString());
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
