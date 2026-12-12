export const repo = 'https://github.com/kys42/agent-branch-office';
export const homepage = 'https://kys42.github.io/agent-branch-office/';
// The pinned public preview is not the current source build. Copy the published metadata,
// never a local build with a similar product name. See website/README.md.
export const tag = 'v0.1.0-preview.1';
export const commit = 'a32ca772b0cd5bc8aead090390b7574e980765d1';
export const release = repo + '/releases/tag/' + tag;
const files = repo + '/releases/download/' + tag + '/';
export const mac = files + 'Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg';
export const windows = files + 'Agent-Office-0.1.0-Windows-x64-a32ca77.zip';
export const checksums = files + 'SHA256SUMS.txt';
export const downloads = [
  { url: mac, sha256: '6877ce66331dc69207dbe9d0b4e9654ea5201ae68b94f70a753963cc164c3832' },
  { url: windows, sha256: '35576f3700ef4db53956a7c7dac9b594abf8e7c00bdd38cf113b503aea6b0fda' },
];
