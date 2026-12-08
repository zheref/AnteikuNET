// ops/**/*.mts (ANT#2): the same Babel transform as jest-preprocess.cjs. babel-jest's own coverage
// instrumentation skips the .mts extension, so this transformer declines to instrument and Jest
// instruments the output itself, which honours collectCoverageFrom for any extension.
const transformer = require("babel-jest").createTransformer({ presets: ["babel-preset-gatsby", "@babel/preset-typescript"] });
module.exports = { ...transformer, canInstrument: false };
