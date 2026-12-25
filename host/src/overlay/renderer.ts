interface OverlayBridge {
  onUpdate(cb: (data: { deviceName: string; count: number }) => void): void;
  disconnectAll(): void;
}

declare global {
  interface Window {
    cyberlinkOverlay: OverlayBridge;
  }
}

export {};

const labelEl = document.getElementById('label')!;
const btn = document.getElementById('disconnectBtn')!;

window.cyberlinkOverlay.onUpdate((data) => {
  const suffix = data.count > 1 ? ` (+${data.count - 1})` : '';
  labelEl.textContent = `CyberLink session active — ${data.deviceName}${suffix}`;
});

btn.addEventListener('click', () => {
  window.cyberlinkOverlay.disconnectAll();
});
