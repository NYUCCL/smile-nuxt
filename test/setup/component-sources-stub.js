// Stand-in for the Nitro virtual module src/module.ts registers at build time
// (#smile-component-sources). Under vitest there is no Nitro build, so
// vitest.config.js aliases the import here; tests can replace it with
// vi.mock('#smile-component-sources', ...).
export default {}
