// Mode standalone: semua (React, Remotion, web-renderer) ikut masuk ke project.js.
// Tidak butuh ekstensi dan tidak bergantung pada esm.sh. Jalankan: npm run build:full
export * from './index';
export {renderMediaOnWeb, canRenderMediaOnWeb} from '@remotion/web-renderer';
