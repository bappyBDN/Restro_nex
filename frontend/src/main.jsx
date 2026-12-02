import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { LangProvider } from "./lib/i18n";
import { ApprovalProvider, ToastProvider } from "./components/ui";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <LangProvider>
        <ToastProvider>
          <ApprovalProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ApprovalProvider>
        </ToastProvider>
      </LangProvider>
    </BrowserRouter>
  </React.StrictMode>
);
