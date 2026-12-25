export function formatAgo(iso: string): string {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function formatMinutes(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = Math.round(totalMin % 60);
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

export function formatTimeIst(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

export function statusColor(status: string): string {
  switch (status) {
    case 'MOVING':
      return '#0e7a3d';
    case 'IDLE':
      return '#f2790d';
    case 'PARKED':
      return '#1976d2';
    case 'NO_DATA':
    case 'EXPIRED':
      return '#dc2626';
    default:
      return '#64748b';
  }
}

export function statusBgClass(status: string): string {
  switch (status) {
    case 'MOVING':
      return 'bg-[#e8f5ee] text-[#0a5c2e] dark:bg-[#123324] dark:text-[#7fd6a4]';
    case 'IDLE':
      return 'bg-[#fff1e3] text-[#9a4600] dark:bg-[#33200d] dark:text-[#ffb066]';
    case 'PARKED':
      return 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300';
    case 'NO_DATA':
    case 'EXPIRED':
      return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  }
}

let sharedAudioCtx: AudioContext | null = null;

/** Play crisp Web Audio alert beep using a singleton AudioContext (prevents memory/handle leak) */
export function playAlertBeep(critical = false, volumePct = 80) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = critical ? 'sawtooth' : 'sine';
    osc.frequency.value = critical ? 880 : 620;
    const clampedVol = Math.max(0, Math.min(100, volumePct)) / 100;
    gain.gain.value = 0.14 * clampedVol;
    if (gain.gain.value <= 0.001) return;
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start();
    osc.stop(sharedAudioCtx.currentTime + (critical ? 0.28 : 0.14));
  } catch {
    // Ignore autoplay restrictions silently
  }
}
