import { Resvg } from "@resvg/resvg-js";

/** Rasterises the poster SVG with resvg (system fonts). */
export function svgToPng(svg: string, scale = 1): Buffer {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    font: { loadSystemFonts: true, defaultFontFamily: "Arial", sansSerifFamily: "Arial" },
    background: "rgba(0,0,0,0)",
  });
  return resvg.render().asPng();
}
