// Where local-embed.js was loaded from; read while the classic script runs, since document.currentScript is null afterwards.
export const scriptBase = typeof document === 'undefined' ? '' : (document.currentScript as HTMLScriptElement | null)?.src || '';
