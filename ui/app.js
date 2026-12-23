const { getVersion } = window.__TAURI__.app;

getVersion().then((version) => {
  document.getElementById('version').textContent = `Versión ${version}`;
});
