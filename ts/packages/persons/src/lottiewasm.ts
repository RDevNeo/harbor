// ThorVG's WebAssembly build as dotlottie-web ships it: a file on disk (the app bundle embeds it, scripts/build.ts
// embedAssets, and writes it out once). Imported only when a Lottie sticker is first drawn (lottie.ts).
import wasm from "@lottiefiles/dotlottie-web/dotlottie-player.wasm" with { type: "file" };

export default wasm;
