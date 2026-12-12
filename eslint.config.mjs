import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  { rules: { "@next/next/no-img-element": "off" } },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "mobile/**", // the app has its own setup (npx expo lint)
      "web/**", // the Angular website has its own (ng lint, ng test)
      "api/**",
      "android/**",
      "ios/**",
      "infra/**",
    ],
  },
];

export default eslintConfig;
