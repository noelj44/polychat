import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Polyglot Chat – Live-Übersetzung",
    short_name: "Polyglot",
    description: "Echtzeit-Chat mit automatischer Übersetzung – jeder schreibt und liest in seiner Sprache.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b0b0d",
    theme_color: "#1c1c1e",
    lang: "de",
    categories: ["social", "communication"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
