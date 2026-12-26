'use client';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#f6faf7', color: '#10201a', display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div style={{ maxWidth: 420, width: '100%', background: '#fff', border: '1px solid #e2ece5', borderRadius: 20, padding: 28, textAlign: 'center', boxShadow: '0 12px 32px rgba(16,32,26,.08)' }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 20 }}>VandeTrack Recovery</h1>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#5c6f64', lineHeight: 1.5 }}>
            A critical rendering error occurred. Your GPS hardware stream and server data are unaffected.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ background: '#0e7a3d', color: '#fff', border: 0, borderRadius: 999, padding: '10px 22px', fontSize: 13, fontWeight: 700, cursor: 'pointer', marginRight: 8 }}
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ background: '#fff', color: '#10201a', border: '1px solid #d7e2da', borderRadius: 999, padding: '10px 22px', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
