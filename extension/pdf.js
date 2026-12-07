// 외부 라이브러리 없이 "페이지 이미지 → PDF" 를 만드는 작은 PDF 작성기
// - JPEG 은 다시 압축하지 않고 그대로 넣음 (DCTDecode, 화질 손실 없음)
// - PNG 등 나머지는 RGB 픽셀을 deflate 로 압축해서 넣음 (FlateDecode, 무손실)
(function (root) {
  "use strict";

  // JPEG 헤더에서 크기·채널 수 읽기 (디코딩 없이)
  function jpegInfo(b) {
    if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += 1; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      // SOF0~SOF15 (DHT=C4, JPG=C8, DAC=CC 제외)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return {
          h: (b[i + 5] << 8) | b[i + 6],
          w: (b[i + 7] << 8) | b[i + 8],
          comps: b[i + 9],
          progressive: m === 0xc2,
        };
      }
      i += 2 + len;
    }
    return null;
  }

  const enc = new TextEncoder();

  // pages: [{ w, h, data: Uint8Array, filter: "DCTDecode"|"FlateDecode", cs: "DeviceRGB"|"DeviceGray" }]
  // dpi: 이미지 픽셀 → PDF 포인트 환산 기준 (96이면 화면에서 보던 크기)
  function buildPdf(pages, opts) {
    const dpi = (opts && opts.dpi) || 96;
    const title = (opts && opts.title) || "";
    const parts = [];
    const offsets = [0];
    let pos = 0;
    const push = (x) => {
      const u = typeof x === "string" ? enc.encode(x) : x;
      parts.push(u);
      pos += u.length;
    };
    const startObj = (n) => { offsets[n] = pos; push(`${n} 0 obj\n`); };

    push("%PDF-1.4\n");
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // 바이너리 표시 주석

    const n = pages.length;
    const pageObj = (k) => 4 + k * 3;
    const infoObj = 3;

    startObj(1);
    push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    startObj(2);
    const kids = pages.map((_, k) => `${pageObj(k)} 0 R`).join(" ");
    push(`<< /Type /Pages /Count ${n} /Kids [${kids}] >>\nendobj\n`);

    startObj(infoObj);
    push(`<< /Producer (LMS PDF Downloader) /Title ${pdfText(title)} >>\nendobj\n`);

    pages.forEach((p, k) => {
      const W = +(p.w * 72 / dpi).toFixed(2);
      const H = +(p.h * 72 / dpi).toFixed(2);
      const po = pageObj(k), co = po + 1, io = po + 2;

      startObj(po);
      push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] ` +
           `/Resources << /XObject << /Im0 ${io} 0 R >> >> /Contents ${co} 0 R >>\nendobj\n`);

      const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      startObj(co);
      push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);

      startObj(io);
      push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} ` +
           `/ColorSpace /${p.cs} /BitsPerComponent 8 /Filter /${p.filter} /Length ${p.data.length} >>\nstream\n`);
      push(p.data);
      push("\nendstream\nendobj\n");
    });

    const size = 4 + n * 3;
    const xrefPos = pos;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let i = 1; i < size; i++) xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    push(xref);
    push(`trailer\n<< /Size ${size} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
    return parts;
  }

  // 제목(한글 포함)을 PDF 문자열로: UTF-16BE + BOM, 16진수
  function pdfText(s) {
    let hex = "FEFF";
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        hex += (0xd800 + (v >> 10)).toString(16).padStart(4, "0");
        hex += (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0");
      } else {
        hex += cp.toString(16).padStart(4, "0");
      }
    }
    return `<${hex.toUpperCase()}>`;
  }

  const api = { jpegInfo, buildPdf, pdfText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.__lmsPdfLib = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
