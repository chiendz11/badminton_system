import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "react-hot-toast";
import "../shared/styles/fonts.css";
import "../shared/styles/index.css";
import App from "./App.jsx";
import "../shared/styles/global.css";

import { SessionProvider } from "../shared/session/SessionContext.jsx";
import { webQueryClient } from "../shared/query/queryClient.tsx";

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <QueryClientProvider client={webQueryClient}>
      <SessionProvider>
        <App />
        <Toaster position="top-right" />
      </SessionProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
