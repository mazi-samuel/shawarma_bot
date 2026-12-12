import { ImageResponse } from "next/og";

export const alt = "OGA MAZI: Chat. Order. Paid.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// The share card for links to the site: the mark, the line, the tagline.
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 90px",
          background: "#0E4B3A",
          color: "#FFF8EC",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 640 }}>
          <div style={{ display: "flex", fontSize: 92, fontWeight: 800, lineHeight: 0.98, letterSpacing: -3 }}>
            Oga, an order just landed.
          </div>
          <div style={{ display: "flex", marginTop: 34, fontSize: 34, color: "#F6A821", fontWeight: 700 }}>
            Chat. Order. Paid.
          </div>
        </div>
        <svg width="300" height="360" viewBox="72 48 368 444">
          <path
            d="M158 180v-30c0-52 40-82 98-82s98 30 98 82v30"
            fill="none"
            stroke="#F6A821"
            strokeWidth="26"
            strokeLinecap="round"
          />
          <path
            d="M140 160h232a60 60 0 0 1 60 60v140a60 60 0 0 1-60 60H214l-86 60c-9 6-20-2-17-12l17-58c-28-8-48-32-48-62V220a60 60 0 0 1 60-60z"
            fill="#FFF8EC"
          />
          <path d="M184 292l52 52 100-108" fill="none" stroke="#0E4B3A" strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    ),
    size
  );
}
