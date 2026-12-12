import { expect, test } from "bun:test";
import { signedUrlExpired, socialPhotoKey, socialPhotoStale } from "../src/model/data.ts";
import type { Person } from "../src/model/types.ts";

const now = Date.parse("2026-12-03T14:00:00Z");
const tt = (exp: number) => `https://p19-common-sign.tiktokcdn.com/a.jpeg?dr=1&x-expires=${exp}&x-signature=x`;
const base = { id: "p", name: "A", discordId: "", storeIds: [], listIds: [], notes: "", createdAt: "", updatedAt: "", socials: ["https://www.tiktok.com/@a"] } as unknown as Person;

test("signedUrlExpired", () => {
  expect(signedUrlExpired(tt(now / 1000 - 60), now)).toBe(true);
  expect(signedUrlExpired(tt(now / 1000 + 3600), now)).toBe(false);
  expect(signedUrlExpired("https://yt3.googleusercontent.com/x=s240", now)).toBe(false);
  expect(signedUrlExpired(undefined, now)).toBe(false);
});

test("a read picture whose signed URL expired is read again", () => {
  const p = { ...base, socialPhotoAt: new Date(now - 60_000).toISOString(), socialPhotoOf: socialPhotoKey(base) };
  expect(socialPhotoStale({ ...p, socialPhoto: tt(now / 1000 + 3600) }, now)).toBe(false);
  expect(socialPhotoStale({ ...p, socialPhoto: tt(now / 1000 - 60) }, now)).toBe(true);
});

test("a picture the profile gave already expired isn't read again before the day is over", () => {
  const p = { ...base, socialPhotoAt: new Date(now - 60_000).toISOString(), socialPhotoOf: socialPhotoKey(base), socialPhoto: tt(now / 1000 - 6 * 86400) };
  expect(socialPhotoStale(p, now)).toBe(false);
  expect(socialPhotoStale(p, now + 25 * 3600_000)).toBe(true);
});
