// Install the handler before loading WebAssembly so a cold start cannot lose the initial message.
// No files or notes are passed into the reference checks.
self.onmessage = async event => {
  try {
    const { run } = await import("./engine.js");
    const { action, value } = event.data;
    if (!["diff", "spec", "sarif", "verify"].includes(action)) throw new Error("Unknown check.");
    const result = run(action, action === "verify" ? new Date().toISOString() : value);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
