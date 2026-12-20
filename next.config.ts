import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  transpilePackages: ["mantra-engine"],
  turbopack: {
    // mantra-engine is symlinked from ../mantra-engine, outside the default root.
    root: path.resolve(process.cwd(), ".."),
  },
  webpack(config) {
    // Let Transformers.js load and cache the matching ONNX WASM from its CDN.
    config.resolve.conditionNames = [
      "onnxruntime-web-use-extern-wasm",
      ...(config.resolve.conditionNames ?? ["..."])
    ];
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js","mjs"]
    };
    return config;
  }
};

export default nextConfig;
