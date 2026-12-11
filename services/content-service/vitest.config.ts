import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// esbuild (mặc định của Vitest) không phát metadata decorator, làm DI kiểu constructor
// và ValidationPipe (đọc kiểu DTO) hỏng ngầm. SWC phát metadata giống tsc nên test
// phản ánh đúng hành vi production.
export default defineConfig({
    plugins: [swc.vite({ module: { type: 'es6' } })],
    test: {
        environment: 'node',
        testTimeout: 15_000,
    },
});
