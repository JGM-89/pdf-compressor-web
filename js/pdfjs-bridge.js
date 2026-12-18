(function() {
  'use strict';

  // Runtime data pdf.js fetches on demand (all served from this site).
  // Without these, JPEG2000 / JBIG2 images (common in scans) fail to render,
  // CJK text using predefined CMaps is missing, and non-embedded standard
  // fonts are substituted badly.
  var PDFJS_ASSETS = {
    wasmUrl: '/vendor/pdfjs/wasm/',
    cMapUrl: '/vendor/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
    iccUrl: '/vendor/pdfjs/iccs/'
  };

  window.PDFJS_READY = import('/vendor/pdf.min.mjs').then(function(lib) {
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';

    // Module namespaces are read-only, so expose a copy whose getDocument
    // always includes the asset URLs above. Every tool goes through this.
    var pdfjsLib = Object.assign({}, lib, {
      getDocument: function(src) {
        var params = (src && typeof src === 'object' && !(src instanceof Uint8Array) && !(src instanceof ArrayBuffer)) ?
          src : { data: src };
        return lib.getDocument(Object.assign({}, PDFJS_ASSETS, params));
      }
    });

    window.pdfjsLib = pdfjsLib;
    window['pdfjs-dist/build/pdf'] = pdfjsLib;
    return pdfjsLib;
  }).catch(function(err) {
    console.error('Failed to load pdf.js:', err);
    throw err;
  });
  // Avoid an unhandled-rejection warning before a caller attaches a handler.
  window.PDFJS_READY.catch(function() {});
})();
