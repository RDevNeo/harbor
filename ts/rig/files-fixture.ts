// Made-up files of every kind a message can have, for the screenshots of their previews (phonehub.ts): a PDF of two
// pages, one that isn't really a PDF, pictures (PNG, WebP), a video, a DOCX and a ZIP. Nobody's real data.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

/** A PDF of plain text pages. */
function pdf(pages: string[][]): string {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  pages.forEach((lines, i) => {
    const text = lines.map((l, n) => `BT /F1 ${n === 0 ? 26 : 13} Tf 60 ${770 - (n === 0 ? 0 : 24 + n * 24)} Td (${esc(l)}) Tj ET`).join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objs.map((o, i) => {
    const here = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return here;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${out}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

export interface SampleFiles {
  pdf: string;
  bad: string;
  png: string;
  webp: string;
  mp4: string;
  docx: string;
  zip: string;
}

export async function writeSampleFiles(dir: string): Promise<SampleFiles> {
  mkdirSync(dir, { recursive: true });
  const at = (name: string) => join(dir, name);
  const out: SampleFiles = { pdf: at("partnership-proposal.pdf"), bad: at("damaged.pdf"), png: at("storefront.png"), webp: at("banner.webp"), mp4: at("unboxing.mp4"), docx: at("meeting-notes.docx"), zip: at("brand-assets.zip") };
  writeFileSync(out.pdf, pdf([["Partnership proposal", "Prepared for Aurora Studio, November 2026", "", "1. Goal: three videos in December about the new storefront.", "2. Payment: after each video is approved.", "3. Dates: 5, 12 and 19 December."], ["Terms", "Either side can end this with two weeks' notice."]]), "latin1");
  writeFileSync(out.bad, "this isn't a PDF");
  const art = (w: number, h: number, a: string, b: string, text: string) =>
    sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * 0.72}" cy="${h * 0.4}" r="${Math.min(w, h) * 0.2}" fill="#ffffff55"/><text x="40" y="${h - 50}" font-family="sans-serif" font-size="48" fill="white">${text}</text></svg>`));
  await art(1000, 700, "#2b8ad9", "#7c6cf2", "Storefront").png().toFile(out.png);
  await art(1000, 700, "#d9822b", "#d63a7a", "Banner").webp().toFile(out.webp);
  copyFileSync(join(import.meta.dir, "fixtures", "rig-video.mp4"), out.mp4);
  writeFileSync(out.docx, Buffer.alloc(48_000, 7));
  writeFileSync(out.zip, Buffer.alloc(1_400_000, 7));
  return out;
}
