const icons = {
  plus: '<path d="M12 4v16M4 12h16"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="M20 12H4m7-7-7 7 7 7"/>',
  external: '<path d="M6 18 18 6M6 6h12v12"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  checked: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  reviewing: '<circle cx="12" cy="12" r="9"/><path d="M12 6a6 6 0 0 1 0 12Z" fill="currentColor" stroke="none"/>',
  draft: '<circle cx="12" cy="12" r="9" stroke-dasharray="3 3.28"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  filter: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.4"/><circle cx="15" cy="17" r="2.4"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5" stroke-width="2"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  layers: '<path d="m2 7 10-5 10 5-10 5zm0 5 10 5 10-5M2 17l10 5 10-5"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  folder: '<path d="M2 5a1 1 0 0 1 1-1h6l2 3h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
  file: '<path d="M5 2h9l5 5v15H5zm9 0v6h5M9 13h6m-6 4h5"/>',
  code: '<path d="m7 7-5 5 5 5M17 7l5 5-5 5M14 3l-4 18"/>',
  commit: '<path d="M1 12h6m10 0h6"/><circle cx="12" cy="12" r="5"/>',
  more: '<path stroke-width="3.2" d="M4 12h.1m7.9 0h.1m7.9 0h.1"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V3H3v13h2"/>',
  github: '<path fill="currentColor" stroke="none" d="M12 .6A11.7 11.7 0 0 0 8.3 23.4c.6.1.8-.25.8-.56v-2.2c-3.25.72-3.94-1.38-3.94-1.38-.53-1.35-1.3-1.7-1.3-1.7-1.06-.73.09-.71.09-.71 1.17.08 1.79 1.2 1.79 1.2 1.04 1.8 2.74 1.29 3.4.99.1-.76.4-1.28.75-1.57-2.6-.3-5.33-1.3-5.33-5.8 0-1.28.46-2.33 1.21-3.15-.12-.3-.53-1.5.11-3.12 0 0 .98-.32 3.22 1.2a11.2 11.2 0 0 1 5.86 0c2.24-1.52 3.22-1.2 3.22-1.2.64 1.62.23 2.82.11 3.12a4.56 4.56 0 0 1 1.21 3.15c0 4.51-2.74 5.5-5.35 5.79.43.37.8 1.08.8 2.18v3.2c0 .31.22.67.82.56A11.7 11.7 0 0 0 12 .6"/>'
};

export function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${icons[name]}</svg>`;
}

const chains = {
  Ethereum: '<path fill="#a7b9fb" d="M12 0 4.5 12 12 16Z"/><path fill="#7188d3" d="m12 0 7.5 12-7.5 4Z"/><path fill="#94aaf6" d="M12 24 4.5 13.5 12 18Z"/><path fill="#647bce" d="m12 24 7.5-10.5L12 18Z"/>',
  Solana: '<path fill="#54efaf" d="M5 3h18l-4 4H1Z"/><path fill="#49b9e3" d="M1 10h18l4 4H5Z"/><path fill="#ad65ff" d="M5 17h18l-4 4H1Z"/>',
  Base: '<circle cx="12" cy="12" r="11" fill="#2565ff"/><path d="M5 11a7 7 0 1 1 0 2h9v-2Z" fill="white"/>',
  Arbitrum: '<path d="m12 1 10 5.5v11L12 23 2 17.5v-11Z" fill="#213147" stroke="#a1bbe0" stroke-width="1.5"/><path d="M3 15 9 5h3L4.5 18Zm3 4 8-14h3L9 21Z" fill="white"/><path fill="#35abff" d="m13 17 2-3 3 5-3 1zm3-5 2-3 4 7-2 2Z"/>',
  Optimism: '<circle cx="12" cy="12" r="11" fill="#f52d37"/><text x="4" y="15" font-size="10" font-style="italic" fill="white" font-weight="800">OP</text>',
  Polygon: '<path fill="none" stroke="#a881ff" stroke-width="3" d="m9 10-3-2-4 2v5l4 2 12-7 4 2V7l-4-2-4 2v3m0 5 4 2 4-2v-3"/>',
};

export function chain(network) {
  return chains[network] ? `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">${chains[network]}</svg>` : icon("layers");
}

const marks = [
  '<path d="M2 22 13 3h5L7 22Zm8 0 9-15 3 5-6 10Zm9 0 4-7 4 7Z"/>',
  Array.from({ length: 10 }, (_, i) => `<ellipse cx="11" cy="7.5" rx="2.4" ry="5.9" transform="rotate(${36 * i} 14 14)"/>`).join(""),
  '<path d="M14 1 25 7v13l-5 3V10L9 4ZM3 8l5-2 10 6v13l-4 2-1-12Zm0 3 8 5v9l-8-5Z"/>',
  '<path d="M14 1 27 14 14 27 1 14Zm0 6-7 7 7 7 7-7Z" fill-rule="evenodd"/><path d="m14 10 4 4-4 4-4-4Z"/>'
];

export function mark(index) {
  return `<span aria-hidden="true" class="mark m${index}"><svg viewBox="0 0 28 28" width="26" height="26" fill="currentColor">${marks[index]}</svg></span>`;
}
