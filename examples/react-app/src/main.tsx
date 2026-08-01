import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { auth_app } from "./app.tsx";
import "./styles.css";

const root_element = document.getElementById("root");

if (root_element === null) {
  throw new Error("the React root element #root is missing");
}

createRoot(root_element).render(createElement(auth_app));
