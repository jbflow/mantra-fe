import { useState } from "react";
import { useTheme } from "@/domains/theme/useTheme";

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const [rotation, setRotation] = useState(0);
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      style={{ transform: `rotate(${rotation}deg)` }}
      onClick={() => {
        setRotation((current) => current + 180);
        toggleTheme();
      }}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <g transform="matrix(1 0 0 -1 0 100)">
          <path
            className="yin-yang-light"
            d="M 50 5
         A 45 45 0 0 1 50 95
         A 22.5 22.5 0 0 1 50 50
         A 22.5 22.5 0 0 0 50 5 Z"
          />
          <path
            className="yin-yang-dark"
            d="M 50 5
         A 45 45 0 0 0 50 95
         A 22.5 22.5 0 0 0 50 50
         A 22.5 22.5 0 0 1 50 5"
          />
          <circle className="yin-yang-dark" cx="50" cy="27.5" r="4" />
          <circle className="yin-yang-light" cx="50" cy="72.5" r="4" />
        </g>
      </svg>
    </button>
  );
}
