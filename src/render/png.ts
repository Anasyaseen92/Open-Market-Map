import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";

/** Vercel's servers have no fonts of their own, and text without a font is simply not drawn. */
function bundledFonts(): string[] {
  if (!process.env.VERCEL) return [];
  const { resolve } = createRequire(import.meta.url);
  return ["400Regular/Inter_400Regular", "600SemiBold/Inter_600SemiBold", "700Bold/Inter_700Bold"].map((f) => resolve(`@expo-google-fonts/inter/${f}.ttf`));
}
const fontFiles = bundledFonts();

/** Rasterises the poster SVG with resvg (system fonts, or the bundled Inter when hosted). */
export function svgToPng(svg: string, scale = 1): Buffer {
  const family = fontFiles.length ? "Inter" : "Arial";
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    font: { loadSystemFonts: !fontFiles.length, fontFiles, defaultFontFamily: family, sansSerifFamily: family },
    background: "rgba(0,0,0,0)",
  });
  return resvg.render().asPng();
}
