# PDF Compressor Web

A free, private PDF toolkit that runs entirely in your browser. Compress, merge, split, manage pages, password-protect and OCR PDFs. No uploads, no servers, no tracking.

**[Try it live at pdf-compressor.org](https://pdf-compressor.org/)**

## Tools

| Tool | URL | What it does |
|------|-----|-------------|
| **Compress** | [/](https://pdf-compressor.org/) | Reduce PDF file size with four compression modes |
| **Merge** | [/merge/](https://pdf-compressor.org/merge/) | Combine multiple PDFs into one, with drag-to-reorder |
| **Split** | [/split/](https://pdf-compressor.org/split/) | Extract pages by range, split every N pages, or pick individual pages |
| **Pages** | [/pages/](https://pdf-compressor.org/pages/) | Rotate, reorder, and remove pages with a visual thumbnail grid |
| **Protect** | [/protect/](https://pdf-compressor.org/protect/) | Add or remove password protection (AES-256) |
| **OCR** | [/ocr/](https://pdf-compressor.org/ocr/) | Make scanned PDFs searchable with a selectable text layer |

## Compression Modes

| Mode | What it does | Quality impact |
|------|-------------|----------------|
| **Lossless Cleanup** | Strips metadata, XMP, and Photoshop bloat (8BIM resource blocks) | None - visually identical |
| **Compress Images** | Re-encodes images at lower JPEG quality and DPI. Handles FlateDecode, TIFF/PNG Predictors, grayscale optimisation, and Photoshop composite stubbing. Uses sampled preflight estimates for target-size guidance. | Minimal at default settings |
| **Flatten to Images** | Renders each page as a JPEG image and rebuilds the PDF | Text becomes non-selectable |
| **Structural Cleanup** | Uses qpdf WebAssembly to repack object streams and recompress PDF structure | None intended - preserves document content |

## Privacy & Security

Everything runs 100% client-side using JavaScript. No server, no uploads, no tracking. Your PDFs are processed entirely in your browser's memory and never transmitted anywhere.

Third-party libraries (including the OCR engine and its language data) are pinned through npm and vendored into the site, so it makes no requests to other domains at runtime. Every page sets a Content Security Policy with `connect-src 'self'`; see [/privacy/](https://pdf-compressor.org/privacy/) for how to verify this yourself.

## Tech

Plain HTML/CSS/JS with a small npm vendor step for pinned PDF libraries. Installable as a PWA for offline use after the first load.

| Library | License | Used for |
|---------|---------|----------|
| [pdf-lib](https://pdf-lib.js.org/) v1.17.1 | MIT | PDF parsing, manipulation, and saving |
| [pdf.js](https://mozilla.github.io/pdf.js/) v5.7.284 | Apache 2.0 | Page rendering and thumbnail generation (with its OpenJPEG, JBIG2 and QCMS decoders, CMaps and standard fonts) |
| [qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm) v0.3.0 (qpdf 12.2) | ISC / Apache 2.0 | Structural optimisation, AES-256 encryption and lossless decryption of protected PDFs |
| [Tesseract.js](https://github.com/naptha/tesseract.js) v5.1.1 | Apache 2.0 | OCR (with tesseract.js-core and the 4.0.0_best_int language data) |

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for version history.

## Development

Install dependencies and refresh vendored browser assets:

```bash
npm install
npm run vendor
```

## License

[MIT](LICENSE)
