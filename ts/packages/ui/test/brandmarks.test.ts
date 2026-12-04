import { expect, test } from "bun:test";
import { join } from "node:path";

// The brands' logos are simple-icons' paths, the same on the PC (brands.slint) and the phone (BrandPaths.java). The
// hashes are of the `d` in simple-icons 16.39.0's icons/<kind>.svg: a changed or cut path fails here.
const SHA256: Record<string, string> = {
  youtube: "8142fbc0e697bc1b23da1342009a4d68d4f9cdc3bfa55c292e0f4f00f5e1c9bf",
  instagram: "acf15f9fb76fd2bda63eabbd917408607f4a8d4b40b332601765c83fb875ae73",
  tiktok: "4ad895b5783ca940f270665bef1210fb79a34e39c15a61b3aece0eac436c36d1",
  whatsapp: "8bbe960a5a29b570b477b5730b454f2693b365d5d9edd088783ad25ee1666cc1",
  discord: "6806ec0e2319eb7f7d9f5d02636a197d42903ff8f8e9bab0c267c8fabc1b03fe",
  gmail: "46333fca9d75b04ea5935c77a61dba9666aff8d2b26a2daecbcbf84c44da0e51",
  twitch: "fb470c10d602efbd8714448382e0c4e39d1d0f646cc702dabcf408e2cf86a80e",
  x: "a0a8e4521f2dc70e9a6fb8b860dedf3cd0e67bdf279c607ed45b341811025cab",
  // not simple-icons': SpokPay's own mark (fagnersales/spokpay public/brand/spokpay-mark-1x1.svg) on the 24-unit grid
  spokpay: "c14d2a3d6d0d729eda3c31282bbdf977843e5acdd911337e92db0b879f40a2f4",
};

const root = join(import.meta.dir, "../../../..");
const read = (p: string): Promise<string> => Bun.file(join(root, p)).text();
const sha = (s: string): string => new Bun.CryptoHasher("sha256").update(s).digest("hex");

test("the PC's and the phone's logos are simple-icons' paths", async () => {
  const slint = await read("ts/packages/ui/slint/brands.slint");
  const java = await read("android/src/dev/harbor/app/BrandPaths.java");
  const pc = Object.fromEntries([...slint.matchAll(/out property <string> (\w+): "([^"]+)";/g)].map((m) => [m[1]!, sha(m[2]!)]));
  const phone = Object.fromEntries([...java.matchAll(/case "(\w+)": return "([^"]+)";/g)].map((m) => [m[1]!, sha(m[2]!)]));
  expect(pc).toEqual(SHA256);
  expect(phone).toEqual(SHA256);
});

test("no tab draws a logo of its own", async () => {
  for (const f of ["persons", "collector", "ds-list"]) {
    const s = await read(`ts/packages/ui/slint/${f}.slint`);
    expect(s).not.toMatch(/[▶♪◎↗]" :/);
    expect(s).not.toContain("BrandGlyph");
    expect(s).not.toContain("M12.525.02");
  }
});
