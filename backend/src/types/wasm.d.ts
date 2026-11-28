// Import wasm của @resvg/resvg-wasm — wrangler biên dịch thành WebAssembly.Module
// nhờ rules CompiledWasm trong wrangler.toml.
declare module '*.wasm' {
  const mod: WebAssembly.Module;
  export default mod;
}
