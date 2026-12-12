// Adapted from nen v1.0.0 fixtures/gatsby-jest (Gatsby's documented Jest recipe), for TypeScript sources.
module.exports = {
  watchman: false,
  // Nested worktrees contain independent copies of the suites and manual mocks.
  modulePathIgnorePatterns: ["<rootDir>/\\.nen/worktrees/"],
  testEnvironment: "jsdom",
  moduleFileExtensions: ["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "json", "node"],
  transform: { "^.+\\.[jt]sx?$": "<rootDir>/jest-preprocess.cjs", "^.+\\.mts$": "<rootDir>/jest-preprocess-mts.cjs" },
  moduleNameMapper: { "\\.(css|less|sass|scss)$": "identity-obj-proxy", "\\.(jpg|jpeg|png|gif|svg)$": "<rootDir>/__mocks__/file.cjs" },
  testPathIgnorePatterns: ["node_modules", "\\.cache", "public", "<rootDir>/src/__tests__/intranet/helpers.ts"],
  transformIgnorePatterns: ["node_modules/(?!(gatsby)/)"],
  globals: { __PATH_PREFIX__: "" },
  setupFilesAfterEnv: ["<rootDir>/setup-test-env.cjs"],
  // ops/intranet/{anteikunet,serve}.mts are one-line process entries (top-level await, import.meta),
  // exercised end to end by the server test's child process rather than in-band.
  collectCoverageFrom: ["src/**/*.{ts,tsx}", "!src/**/__tests__/**", "ops/**/*.mts", "!ops/intranet/anteikunet.mts", "!ops/intranet/serve.mts"],
};
