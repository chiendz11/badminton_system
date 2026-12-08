import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const gateway = env.DEV_API_GATEWAY_URL || "http://localhost:8081";
  // Socket.IO (namespace /social) bypasses the gateway and goes straight to social-service.
  const social = env.DEV_SOCIAL_URL || "http://localhost:3004";
  // Socket.IO (namespace /notifications, path /notification-socket) goes straight to notification-service.
  const notification = env.DEV_NOTIFICATION_URL || "http://localhost:3006";
  return {
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      host: "0.0.0.0",
      port: 5173,
      proxy: {
        "/api": gateway,
        "/graphql": gateway,
        "/socket.io": { target: social, ws: true },
        "/notification-socket": { target: notification, ws: true },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom", "react-router-dom"],
            icons: ["lucide-react"],
          },
        },
      },
    },
    test: {
      env: { TZ: "Asia/Ho_Chi_Minh" },
      environment: "jsdom",
      setupFiles: ["./test/setup.ts"],
      clearMocks: true,
    },
  };
});
