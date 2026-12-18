const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const vendorDir = path.join(root, 'vendor');
const pdfjs = path.join(root, 'node_modules', 'pdfjs-dist');

const files = [
  {
    from: path.join(root, 'node_modules', 'pdf-lib', 'dist', 'pdf-lib.min.js'),
    to: path.join(vendorDir, 'pdf-lib.min.js')
  },
  {
    from: path.join(pdfjs, 'build', 'pdf.min.mjs'),
    to: path.join(vendorDir, 'pdf.min.mjs')
  },
  {
    from: path.join(pdfjs, 'build', 'pdf.worker.min.mjs'),
    to: path.join(vendorDir, 'pdf.worker.min.mjs')
  },
  {
    from: path.join(root, 'node_modules', '@neslinesli93', 'qpdf-wasm', 'dist', 'qpdf.js'),
    to: path.join(vendorDir, 'qpdf.js')
  },
  {
    from: path.join(root, 'node_modules', '@neslinesli93', 'qpdf-wasm', 'dist', 'qpdf.wasm'),
    to: path.join(vendorDir, 'qpdf.wasm')
  }
];

// pdf.js decoders and data it fetches at runtime. Without these, JPEG2000
// (common in scans) and JBIG2 images fail to render, CJK text that relies
// on predefined CMaps is missing, and non-embedded standard fonts fall back
// to poor substitutes. quickjs-eval (form scripting) is deliberately left out.
const pdfjsWasm = [
  'openjpeg.wasm',
  'openjpeg_nowasm_fallback.js',
  'jbig2.wasm',
  'jbig2_nowasm_fallback.js',
  'qcms_bg.wasm',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_JBIG2',
  'LICENSE_PDFJS_JBIG2',
  'LICENSE_QCMS',
  'LICENSE_PDFJS_QCMS'
];
for (const name of pdfjsWasm) {
  files.push({
    from: path.join(pdfjs, 'wasm', name),
    to: path.join(vendorDir, 'pdfjs', 'wasm', name)
  });
}

const pdfjsDirs = ['cmaps', 'standard_fonts', 'iccs'];

fs.mkdirSync(vendorDir, { recursive: true });

for (const file of files) {
  fs.mkdirSync(path.dirname(file.to), { recursive: true });
  fs.copyFileSync(file.from, file.to);
  console.log(`${path.relative(root, file.from)} -> ${path.relative(root, file.to)}`);
}

for (const dir of pdfjsDirs) {
  const from = path.join(pdfjs, dir);
  const to = path.join(vendorDir, 'pdfjs', dir);
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
  console.log(`${path.relative(root, from)}/ -> ${path.relative(root, to)}/`);
}

// The encryption fork of pdf-lib was replaced by qpdf (AES-256).
fs.rmSync(path.join(vendorDir, 'pdf-lib-with-encrypt.min.js'), { force: true });
