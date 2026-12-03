declare module "*.wasm" {
  const path: string;
  export default path;
}
declare module "*.lock" {
  const text: string;
  export default text;
}
