/* global formatBytes */

/**
 * qpdf (WebAssembly) wrapper.
 *
 * Used for structural optimisation, AES-256 encryption and lossless
 * decryption. The ~1.3 MB wasm module is only fetched the first time one
 * of these functions is called.
 */
var QPDFOptimizer = (function() {
  'use strict';

  var modulePromise = null;
  var scriptPromise = null;
  var runId = 0;
  var activeRuns = 0;
  var stderrLines = [];

  // This qpdf build binds console.error / console.log once, when the
  // module is instantiated, and ignores Module.print / Module.printErr.
  // Install forwarding functions at instantiation time so each run can
  // capture qpdf's messages (needed to tell "wrong password" apart from a
  // damaged file) while other code still logs normally.
  var capturing = false;
  function errorProxy() {
    var line = Array.prototype.join.call(arguments, ' ');
    if (capturing) stderrLines.push(line);
    else console.error.apply(console, arguments);
  }
  function logProxy() {
    if (!capturing) console.log.apply(console, arguments);
  }

  function loadScript() {
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function(resolve, reject) {
      var script = document.createElement('script');
      script.src = '/vendor/qpdf.js';
      script.onload = function() { resolve(); };
      script.onerror = function() {
        scriptPromise = null; // allow a retry after a network hiccup
        reject(new Error('Could not load the PDF engine. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
    return scriptPromise;
  }

  function loadModule() {
    if (modulePromise) return modulePromise;
    modulePromise = loadScript().then(function() {
      if (typeof window.Module !== 'function') {
        throw new Error('The PDF engine did not initialise.');
      }
      var realError = console.error;
      var realLog = console.log;
      console.error = errorProxy;
      console.log = logProxy;
      try {
        return window.Module({
          locateFile: function(file) {
            return file.endsWith('.wasm') ? '/vendor/qpdf.wasm' : '/vendor/' + file;
          },
          noInitialRun: true
        });
      } finally {
        console.error = realError;
        console.log = realLog;
      }
    }).catch(function(err) {
      modulePromise = null;
      throw err;
    });
    return modulePromise;
  }

  function cleanupFS(qpdf, paths) {
    for (var i = 0; i < paths.length; i++) {
      try { qpdf.FS.unlink(paths[i]); } catch (e) { /* ignore */ }
    }
  }

  /**
   * Run qpdf on one input file and return the output file.
   * argsBuilder(inputPath, outputPath) returns the qpdf argument list.
   * Resolves { code, output, stderr }. Exit code 0 = success,
   * 3 = success with warnings, 2 = error (output is null).
   */
  async function run(pdfBytes, argsBuilder) {
    activeRuns++;
    try {
      var qpdf = await loadModule();
      var id = ++runId;
      var inputPath = '/input-' + id + '.pdf';
      var outputPath = '/output-' + id + '.pdf';
      qpdf.FS.writeFile(inputPath, pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes));

      stderrLines = [];
      var code;
      capturing = true;
      try {
        code = qpdf.callMain(argsBuilder(inputPath, outputPath));
      } catch (e) {
        code = (e && typeof e.status === 'number') ? e.status : 2;
      } finally {
        capturing = false;
      }
      var stderr = stderrLines.join('\n');
      var output = null;
      if (code === 0 || code === 3) {
        try { output = qpdf.FS.readFile(outputPath); } catch (e) { output = null; }
        if (!output || output.byteLength === 0) {
          output = null;
          code = 2;
        }
      }
      cleanupFS(qpdf, [inputPath, outputPath]);
      return { code: code, output: output, stderr: stderr };
    } finally {
      activeRuns--;
    }
  }

  function isPasswordError(result) {
    return /password/i.test(result.stderr);
  }

  async function optimize(pdfBytes, onProgress) {
    onProgress(0.05, 'Loading advanced optimizer...');
    await loadModule();
    onProgress(0.35, 'Optimizing PDF structure...');
    var result = await run(pdfBytes, function(input, output) {
      return [
        input,
        output,
        '--object-streams=generate',
        '--recompress-flate',
        '--compression-level=9',
        '--deterministic-id'
      ];
    });
    if (!result.output) {
      throw new Error('The structural optimizer could not process this PDF.' +
        (result.stderr ? ' (' + result.stderr.split('\n').pop() + ')' : ''));
    }
    onProgress(1, 'Done');
    return result.output;
  }

  /**
   * Encrypt with AES-256 (PDF 2.0 / R6), regardless of the input's version.
   * Works on unencrypted input and on encrypted input that opens without
   * a password. Throws { code: 'needs-password' } if the input is itself
   * password-protected.
   */
  async function encrypt(pdfBytes, userPassword, ownerPassword) {
    var result = await run(pdfBytes, function(input, output) {
      return [input, output, '--encrypt', userPassword, ownerPassword, '256', '--'];
    });
    if (!result.output) {
      var err = new Error(isPasswordError(result) ?
        'This PDF already has a password. Unlock it first, then protect it again.' :
        'Could not encrypt this PDF.' + (result.stderr ? ' (' + result.stderr.split('\n').pop() + ')' : ''));
      if (isPasswordError(result)) err.code = 'needs-password';
      throw err;
    }
    return result.output;
  }

  /**
   * Remove encryption losslessly. Pass '' to try without a password
   * (works for PDFs that only restrict printing/copying).
   * Throws { code: 'bad-password' } if the password is missing or wrong.
   */
  async function decrypt(pdfBytes, password) {
    var result = await run(pdfBytes, function(input, output) {
      var args = [];
      if (password) args.push('--password=' + password);
      args.push('--decrypt', input, output);
      return args;
    });
    if (!result.output) {
      var err;
      if (isPasswordError(result)) {
        err = new Error(password ? 'Incorrect password.' : 'This PDF needs a password to open.');
        err.code = 'bad-password';
      } else {
        err = new Error('Could not read this PDF. It may be damaged.' +
          (result.stderr ? ' (' + result.stderr.split('\n').pop() + ')' : ''));
        err.code = 'damaged';
      }
      throw err;
    }
    return result.output;
  }

  function describeSavings(inputBytes, outputBytes) {
    if (outputBytes >= inputBytes) {
      return 'qpdf output was not smaller (' + formatBytes(outputBytes) + ').';
    }
    return 'qpdf saved ' + formatBytes(inputBytes - outputBytes) + '.';
  }

  // Drop our references to the qpdf module so the Emscripten instance
  // (heap, FS, etc.) can be garbage collected. The compiled WASM may still
  // sit in the browser's module cache, but its allocated runtime is freed.
  // Skip if a run is still in flight — it holds its own qpdf reference,
  // and nulling here would force the next call to reload the WASM unnecessarily.
  function release() {
    if (activeRuns > 0) return;
    modulePromise = null;
  }

  return {
    run: run,
    optimize: optimize,
    encrypt: encrypt,
    decrypt: decrypt,
    describeSavings: describeSavings,
    release: release
  };
})();
