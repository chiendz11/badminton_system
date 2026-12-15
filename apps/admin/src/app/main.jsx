import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "react-hot-toast";
import App from "./App.jsx";

import "../shared/styles/fonts.css";
import "../shared/styles/index.css"; // Dùng Tailwind
import { SessionProvider } from "../shared/session/SessionContext.jsx";
import { adminQueryClient } from "../shared/query/queryClient.tsx";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <QueryClientProvider client={adminQueryClient}>
      <SessionProvider>
        <App />
        <Toaster position="top-right" />
      </SessionProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
