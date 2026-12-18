/**
 * PDF analysis - enumerates all objects and categorizes them.
 * Produces the data structure used by the report screen and all compression modes.
 */

/* global PDFLib, yieldToUI, formatBytes */

/**
 * Analyse a PDF file from its raw bytes.
 * @param {Uint8Array} pdfBytes
 * @param {function}   onProgress - callback(fraction, statusText)
 * @returns {Promise<object>} analysis result
 */
async function analyzePDF(pdfBytes, onProgress) {
  var PDFDocument = PDFLib.PDFDocument;
  var PDFName = PDFLib.PDFName;
  var PDFRawStream = PDFLib.PDFRawStream;
  var PDFStream = PDFLib.PDFStream;

  onProgress(0.05, 'Loading PDF\u2026');

  var pdfDoc = await PDFDocument.load(pdfBytes, {
    updateMetadata: false,
    throwOnInvalidObject: false
  });

  var result = {
    pdfDoc: pdfDoc,
    pdfBytes: pdfBytes,
    totalSize: pdfBytes.byteLength,
    pageCount: pdfDoc.getPageCount(),
    categories: {
      metadata:  { size: 0, count: 0 },
      photoshop: { size: 0, count: 0 },
      image:     { size: 0, count: 0 },
      font:      { size: 0, count: 0 },
      vector:    { size: 0, count: 0 },
      other:     { size: 0, count: 0 }
    },
    images: [],          // detailed info for each image XObject
    photoshopRefs: [],   // refs of 8BIM streams for lossless removal
    hasText: false
  };

  onProgress(0.1, 'Scanning objects\u2026');

  // Collect all page content stream refs so we can identify them
  var contentStreamRefs = new Set();
  for (var p = 0; p < result.pageCount; p++) {
    try {
      var page = pdfDoc.getPage(p);
      var contentsRef = page.node.get(PDFName.of('Contents'));
      if (contentsRef) {
        collectRefs(contentsRef, contentStreamRefs, pdfDoc.context);
      }
      // Check for fonts on the page
      try {
        var resources = page.node.get(PDFName.of('Resources'));
        if (resources) {
          var resDict = pdfDoc.context.lookup(resources);
          if (resDict && resDict.get && resDict.get(PDFName.of('Font'))) {
            result.hasText = true;
          }
        }
      } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  var indirectObjects = pdfDoc.context.enumerateIndirectObjects();
  var total = indirectObjects.length;
  var i = 0;

  for (var entry of indirectObjects) {
    var ref = entry[0];
    var obj = entry[1];

    classifyObject(pdfDoc, ref, obj, result, contentStreamRefs);

    i++;
    if (i % 200 === 0) {
      onProgress(0.1 + 0.8 * (i / total), 'Scanning objects (' + i + '/' + total + ')\u2026');
      await yieldToUI();
    }
  }

  onProgress(0.95, 'Finalising analysis\u2026');

  markMaskImages(result.images);

  return result;
}

/**
 * Flag images that another image uses as its /SMask or /Mask. A soft mask
 * has no /SMask of its own, so without this it would look like an ordinary
 * grayscale image and could be resized or re-encoded independently of the
 * image it belongs to, breaking transparency.
 */
function markMaskImages(images) {
  var maskSet = {};
  for (var i = 0; i < images.length; i++) {
    var targets = images[i].maskTargets || [];
    for (var j = 0; j < targets.length; j++) maskSet[targets[j]] = true;
  }
  for (var k = 0; k < images.length; k++) {
    if (maskSet[String(images[k].ref)]) images[k].usedAsMask = true;
  }
}

/**
 * Work out how many 8-bit channels an image's colour space has, for the
 * colour spaces the image compressor can rewrite faithfully as
 * DeviceGray / DeviceRGB. Everything else (Indexed palettes, CMYK,
 * Separation / DeviceN spot colours, Lab, ICC profiles with 4 channels)
 * is reported as unsupported so the image is left untouched.
 * @returns {{channels: number, reason: string}}
 */
function imageColorChannels(colorSpace, csName, ctx) {
  var PDFName = PDFLib.PDFName;
  switch (csName) {
    case 'DeviceRGB':
    case 'CalRGB':
      return { channels: 3, reason: '' };
    case 'DeviceGray':
    case 'CalGray':
      return { channels: 1, reason: '' };
    case 'ICCBased':
      try {
        var stream = resolveValue(colorSpace.get(1), ctx);
        var n = stream && stream.dict ? pdfNumberVal(resolveValue(stream.dict.get(PDFName.of('N')), ctx)) : 0;
        if (n === 1 || n === 3) return { channels: n, reason: '' };
        return { channels: 0, reason: 'ICC profile with ' + (n || '?') + ' channels' };
      } catch (e) {
        return { channels: 0, reason: 'unreadable ICC profile' };
      }
    case '':
      return { channels: 0, reason: 'no colour space' };
    default:
      return { channels: 0, reason: csName + ' colour space' };
  }
}

/**
 * Recursively collect PDFRef values from a Contents entry
 * (which may be a single ref or an array of refs).
 */
function collectRefs(obj, refSet, context) {
  if (!obj) return;
  // PDFRef has objectNumber and generationNumber properties
  if (typeof obj.objectNumber === 'number') {
    refSet.add(obj.toString());
    var looked = context.lookup(obj);
    // PDFArray has a size() method and get() method
    if (looked && typeof looked.size === 'function' && typeof looked.get === 'function' && !looked.dict) {
      for (var j = 0; j < looked.size(); j++) {
        collectRefs(looked.get(j), refSet, context);
      }
    }
  } else if (obj && typeof obj.size === 'function' && typeof obj.get === 'function' && !obj.dict) {
    // PDFArray
    for (var j = 0; j < obj.size(); j++) {
      collectRefs(obj.get(j), refSet, context);
    }
  }
}

/**
 * Resolve a value that may be an indirect reference (PDFRef).
 * Some PDFs store /Type and /Subtype as indirect refs instead of
 * direct name objects. This function dereferences them.
 */
function resolveValue(val, context) {
  if (!val) return val;
  // PDFRef has objectNumber property - resolve it
  if (typeof val.objectNumber === 'number' && context) {
    try { return context.lookup(val); } catch (e) { return val; }
  }
  return val;
}

/**
 * Look up a dict key and resolve indirect references.
 */
function dictLookup(dict, key, context) {
  var val = dict.get(key);
  return resolveValue(val, context);
}

/**
 * Classify a single indirect object into a category.
 */
function classifyObject(pdfDoc, ref, obj, result, contentStreamRefs) {
  var PDFName = PDFLib.PDFName;
  var PDFRawStream = PDFLib.PDFRawStream;
  var ctx = pdfDoc.context;

  // Only streams have meaningful size
  var isStream = (obj instanceof PDFRawStream) ||
                 (obj.contents !== undefined && obj.dict !== undefined);

  if (!isStream) return;

  var size = 0;
  try {
    if (obj.contents) {
      size = obj.contents.length || obj.contents.byteLength || 0;
    }
  } catch (e) {
    return;
  }

  if (size === 0) return;

  var dict = obj.dict;
  if (!dict || !dict.get) return;

  // Resolve values that may be indirect references
  var type = pdfNameStr(dictLookup(dict, PDFName.of('Type'), ctx));
  var subtype = pdfNameStr(dictLookup(dict, PDFName.of('Subtype'), ctx));

  // Metadata streams
  if (type === 'Metadata' || subtype === 'XML') {
    result.categories.metadata.size += size;
    result.categories.metadata.count++;
    return;
  }

  // Image XObjects
  if (subtype === 'Image') {
    result.categories.image.size += size;
    result.categories.image.count++;

    // Collect detailed image info for compression mode
    var filter = dictLookup(dict, PDFName.of('Filter'), ctx);
    var filterName = '';
    // Handle array filters like [FlateDecode] before stringifying the array.
    if (filter && typeof filter.size === 'function') {
      if (filter.size() > 0) {
        filterName = pdfNameStr(resolveValue(filter.get(0), ctx));
      }
    } else {
      filterName = pdfNameStr(filter);
    }

    var width = pdfNumberVal(dictLookup(dict, PDFName.of('Width'), ctx));
    var height = pdfNumberVal(dictLookup(dict, PDFName.of('Height'), ctx));
    var bpc = pdfNumberVal(dictLookup(dict, PDFName.of('BitsPerComponent'), ctx));
    // Handle array color spaces like [ICCBased ref]
    var colorSpace = dictLookup(dict, PDFName.of('ColorSpace'), ctx);
    var csName = '';
    if (colorSpace && typeof colorSpace.size === 'function' && colorSpace.size() > 0) {
      csName = pdfNameStr(resolveValue(colorSpace.get(0), ctx)) || 'Unknown';
    } else {
      csName = pdfNameStr(colorSpace) || '';
    }

    var isMask = false;
    try {
      var maskVal = dictLookup(dict, PDFName.of('ImageMask'), ctx);
      if (maskVal) {
        isMask = (maskVal.value === true) || (maskVal.toString() === 'true');
      }
    } catch (e) { /* ignore */ }

    // Detect Photoshop composite images (/Matte + /SMask = pre-multiplied alpha composite)
    var hasMatte = !!dict.get(PDFName.of('Matte'));
    var hasSMask = !!dict.get(PDFName.of('SMask'));
    var hasMask = !!dict.get(PDFName.of('Mask'));
    var hasDecode = !!dict.get(PDFName.of('Decode'));
    var hasDecodeParms = !!dict.get(PDFName.of('DecodeParms'));
    var colorInfo = imageColorChannels(colorSpace, csName, ctx);
    // Refs of streams this image uses as its transparency mask. Those mask
    // images must not be rewritten on their own (see markMaskImages).
    var maskTargets = [];
    var smaskTarget = dict.get(PDFName.of('SMask'));
    if (smaskTarget && typeof smaskTarget.objectNumber === 'number') maskTargets.push(String(smaskTarget));
    var maskTarget = dict.get(PDFName.of('Mask'));
    if (maskTarget && typeof maskTarget.objectNumber === 'number') maskTargets.push(String(maskTarget));
    var smaskRef = null;
    if (hasMatte) {
      var smaskVal = dict.get(PDFName.of('SMask'));
      if (smaskVal && typeof smaskVal.objectNumber === 'number') {
        smaskRef = smaskVal;
      }
    }

    result.images.push({
      ref: ref,
      width: width,
      height: height,
      filter: filterName,
      colorSpace: csName,
      bpc: bpc || 8,
      channels: colorInfo.channels,         // 1 or 3 when supported, else 0
      colorUnsupported: colorInfo.reason,   // '' when supported
      maskTargets: maskTargets,
      usedAsMask: false,                    // set by markMaskImages()
      rawSize: size,
      isJpeg: filterName === 'DCTDecode',
      isMask: isMask,
      hasMatte: hasMatte,
      hasSMask: hasSMask,
      hasMask: hasMask,
      hasDecode: hasDecode,
      hasDecodeParms: hasDecodeParms,
      smaskRef: smaskRef
    });
    return;
  }

  // Form XObjects (vector artwork) or page content streams
  if (subtype === 'Form' || contentStreamRefs.has(ref.toString())) {
    result.categories.vector.size += size;
    result.categories.vector.count++;
    return;
  }

  // Font streams (direct type/subtype match)
  if (type === 'Font' || subtype === 'Type1' || subtype === 'TrueType' ||
      subtype === 'Type0' || subtype === 'CIDFontType0' || subtype === 'CIDFontType2' ||
      subtype === 'Type1C' || subtype === 'CIDFontType0C' || subtype === 'OpenType') {
    result.categories.font.size += size;
    result.categories.font.count++;
    result.hasText = true;
    return;
  }

  // Font program streams (Length1/2/3 markers from FontDescriptor)
  if (dict.get(PDFName.of('Length1')) || dict.get(PDFName.of('Length2')) ||
      dict.get(PDFName.of('Length3'))) {
    result.categories.font.size += size;
    result.categories.font.count++;
    result.hasText = true;
    return;
  }

  // CMap / ToUnicode streams (font-related, no Type/Subtype)
  // Streams may be Flate-compressed, so decode before checking
  if (!type && !subtype && size < 100000) {
    try {
      var cmapBytes = obj.contents;
      if (dict.get(PDFName.of('Filter'))) {
        cmapBytes = PDFLib.decodePDFRawStream(obj).decode();
      }
      var head = '';
      for (var b = 0; b < Math.min(40, cmapBytes.length); b++) {
        head += String.fromCharCode(cmapBytes[b]);
      }
      if (head.indexOf('/CIDInit') !== -1 || head.indexOf('begincmap') !== -1) {
        result.categories.font.size += size;
        result.categories.font.count++;
        return;
      }
    } catch (e) { /* ignore */ }
  }

  // Photoshop resource data streams (8BIM signature, no Type/Subtype)
  // Streams may be Flate-compressed, so decode before checking signature
  if (!type && !subtype && size >= 4) {
    try {
      var bytes = obj.contents;
      // If stream has a Filter, decode it to get the real bytes
      if (dict.get(PDFName.of('Filter'))) {
        bytes = PDFLib.decodePDFRawStream(obj).decode();
      }
      if (bytes.length >= 4 &&
          bytes[0] === 0x38 &&   // '8'
          bytes[1] === 0x42 &&   // 'B'
          bytes[2] === 0x49 &&   // 'I'
          bytes[3] === 0x4D) {   // 'M'
        result.categories.photoshop.size += size;
        result.categories.photoshop.count++;
        result.photoshopRefs.push(ref);
        return;
      }
    } catch (e) { /* ignore */ }
  }

  // Everything else
  result.categories.other.size += size;
  result.categories.other.count++;
}

/**
 * Extract the string value from a PDFName (e.g. "/Image" → "Image").
 * Works with minified pdf-lib where constructor names are mangled.
 */
function pdfNameStr(obj) {
  if (!obj) return '';
  // PDFName objects have an encodedName property like "/Image"
  if (typeof obj.encodedName === 'string') {
    return obj.encodedName.replace(/^\//, '');
  }
  // Fallback: try toString() which returns "/Name"
  var s = obj.toString ? obj.toString() : '';
  if (s.charAt(0) === '/') {
    return s.substring(1);
  }
  return '';
}

/**
 * Extract a number value from a PDF numeric object.
 */
function pdfNumberVal(obj) {
  if (!obj) return 0;
  if (typeof obj === 'number') return obj;
  // PDFNumber in minified pdf-lib: .value may be a method, not a property
  var v = (typeof obj.value === 'function') ? obj.value() : obj.value;
  if (typeof v === 'number') return v;
  if (typeof obj.numberValue === 'number') return obj.numberValue;
  var s = obj.toString ? obj.toString() : '';
  var n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
