import { ImageResponse } from "next/og";

export const size = {
  width: 192,
  height: 192,
};

export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#09090B",
          borderRadius: 42,
        }}
      >
        <svg
          width="148"
          height="148"
          viewBox="0 0 512 512"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle
            cx="256"
            cy="256"
            r="176"
            stroke="#18181B"
            strokeWidth="28"
          />
          <path
            d="M104 276H172L208 188L252 332L294 216L324 276H408"
            stroke="#10B981"
            strokeWidth="34"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="408" cy="276" r="16" fill="#34D399" />
        </svg>
      </div>
    ),
    {
      ...size,
    }
  );
}
