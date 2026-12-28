import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],

  server: {
    // Restrict the development server to the local machine.
    host: "127.0.0.1",

    // Frontend development server port.
    port: 3000,

    // Forward API requests during local development without Nginx.
    proxy: {
      "/api": "http://127.0.0.1:5000",
    },
  },
});
