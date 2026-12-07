import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./fonts";
import { lifecycle } from "./sdk/lifecycle";
import { sdk, sdkTarget } from "./sdk";

// Якомога раніше - до завантаження тем/картинок (вимога SDK порталу).
lifecycle.loadingStart();

const container = document.getElementById("root");
if (!container) throw new Error("#root not found");

const render = () =>
    createRoot(container).render(
        <StrictMode>
            <App />
        </StrictMode>
    );

// Playgama Bridge: гра не малює й не вантажить нічого, доки initialize() не завершився
// (обовʼязковий порядок старту для JS-ігор). Решта цілей - як раніше, init без очікування в App.
if (sdkTarget === "playgama") void sdk.init().finally(render);
else render();
