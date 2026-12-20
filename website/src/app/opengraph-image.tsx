import { ImageResponse } from "next/og";

export const dynamic = "force-static";
export const alt = "Clipki — Catch it. Clip it. Create.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          backgroundColor: "#101310",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "18px",
              height: "18px",
              borderRadius: "999px",
              backgroundColor: "#B6FF00",
            }}
          />
          <span
            style={{
              fontSize: "22px",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              color: "#9AA79C",
            }}
          >
            Chrome Extension · YouTube
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div
            style={{
              fontSize: "86px",
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 1,
              display: "flex",
              alignItems: "center",
            }}
          >
            <span>clipki</span>
          </div>
          <div
            style={{
              fontSize: "48px",
              fontWeight: 700,
              letterSpacing: "-0.03em",
              display: "flex",
              gap: "14px",
            }}
          >
            <span>Catch it.</span>
            <span style={{ color: "#B6FF00" }}>Clip it.</span>
            <span>Create.</span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid #2A322B",
            paddingTop: "24px",
            fontSize: "22px",
            color: "#9AA79C",
          }}
        >
          <span>Select regions. Capture in real time. Export vertical clips locally.</span>
          <span style={{ color: "#B6FF00" }}>9:16 Studio</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
