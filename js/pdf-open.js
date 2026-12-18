/**
 * Shared PDF opener: makes encrypted PDFs safe for every tool.
 *
 * pdf-lib cannot decrypt. Loading an encrypted PDF with ignoreEncryption
 * copies still-encrypted streams into an unencrypted file, which produces
 * blank or garbled pages. Instead, every tool passes its bytes through
 * PDFOpen.prepare() first:
 *
 *   - Not encrypted              -> bytes returned unchanged (qpdf not loaded)
 *   - Encrypted, no open password (print/copy restrictions only, very common
 *     for bank statements) -> decrypted losslessly with qpdf, no prompt
 *   - Needs a password           -> asks for it, decrypts losslessly
 *
 * Requires js/wasm-optimizer.js (QPDFOptimizer).
 */

/* global QPDFOptimizer */

var PDFOpen = (function() {
  'use strict';

  var ENCRYPT_MARKER = [0x2F, 0x45, 0x6E, 0x63, 0x72, 0x79, 0x70, 0x74]; // "/Encrypt"

  function scanRange(bytes, start, end) {
    var first = ENCRYPT_MARKER[0];
    var n = ENCRYPT_MARKER.length;
    var i = bytes.indexOf(first, start);
    while (i !== -1 && i <= end - n) {
      var match = true;
      for (var k = 1; k < n; k++) {
        if (bytes[i + k] !== ENCRYPT_MARKER[k]) { match = false; break; }
      }
      if (match) return true;
      i = bytes.indexOf(first, i + 1);
    }
    return false;
  }

  /**
   * Cheap check for an /Encrypt entry. The trailer (or xref stream
   * dictionary) holding it sits at the end of the file, or near the start
   * for linearised PDFs, so large files only scan both ends.
   */
  function looksEncrypted(bytes) {
    var len = bytes.length;
    var FULL_SCAN_LIMIT = 16 * 1024 * 1024;
    if (len <= FULL_SCAN_LIMIT) return scanRange(bytes, 0, len);
    var HEAD = 2 * 1024 * 1024;
    var TAIL = 8 * 1024 * 1024;
    return scanRange(bytes, 0, HEAD) || scanRange(bytes, len - TAIL, len);
  }

  /* ── Password dialog ─────────────────────────────────────────────── */

  var stylesInjected = false;
  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    var css =
      '.pdfopen-backdrop{position:fixed;inset:0;background:rgba(2,8,20,.72);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px}' +
      '.pdfopen-dialog{background:var(--bg-card,#111d2e);border:1px solid var(--border-color,#1e3a5f);border-radius:12px;padding:24px;max-width:420px;width:100%;color:var(--text-primary,#e2e8f0);box-shadow:0 20px 50px rgba(0,0,0,.5)}' +
      '.pdfopen-dialog h2{font-size:18px;margin:0 0 8px}' +
      '.pdfopen-dialog p{font-size:14px;line-height:1.5;margin:0 0 16px;color:#94a3b8}' +
      '.pdfopen-file{font-weight:600;color:var(--text-primary,#e2e8f0);word-break:break-all}' +
      '.pdfopen-dialog input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--border-color,#1e3a5f);background:var(--bg-primary,#0b1929);color:var(--text-primary,#e2e8f0);font-size:15px}' +
      '.pdfopen-dialog input:focus{outline:2px solid var(--accent-blue,#3b82f6);outline-offset:1px}' +
      '.pdfopen-error{color:#f87171;font-size:13px;min-height:18px;margin:8px 0 0}' +
      '.pdfopen-actions{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}' +
      '.pdfopen-actions button{padding:9px 16px;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer;border:1px solid var(--border-color,#1e3a5f);background:transparent;color:var(--text-primary,#e2e8f0)}' +
      '.pdfopen-actions .pdfopen-primary{background:#2563eb;border-color:#2563eb;color:#fff}' +
      '.pdfopen-actions button:disabled{opacity:.6;cursor:wait}' +
      '.pdfopen-actions button:focus-visible{outline:2px solid #93c5fd;outline-offset:2px}';
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
  }

  /**
   * Show the password dialog. tryPassword(pw) must resolve on success or
   * reject with err.code === 'bad-password' to keep the dialog open.
   * Resolves with tryPassword's result, rejects { code: 'cancelled' }.
   */
  function askForPassword(fileName, note, tryPassword) {
    injectStyles();
    return new Promise(function(resolve, reject) {
      var previousFocus = document.activeElement;
      var backdrop = document.createElement('div');
      backdrop.className = 'pdfopen-backdrop';
      backdrop.innerHTML =
        '<div class="pdfopen-dialog" role="dialog" aria-modal="true" aria-labelledby="pdfopen-title">' +
          '<h2 id="pdfopen-title">This PDF is password-protected</h2>' +
          '<p>Enter the password to open <span class="pdfopen-file"></span>. ' +
          'It is checked on your device and never sent anywhere.<span class="pdfopen-note"></span></p>' +
          '<form>' +
            '<label for="pdfopen-pw" class="sr-only" style="position:absolute;left:-9999px">PDF password</label>' +
            '<input id="pdfopen-pw" type="password" autocomplete="off" placeholder="PDF password">' +
            '<p class="pdfopen-error" role="alert"></p>' +
            '<div class="pdfopen-actions">' +
              '<button type="button" class="pdfopen-cancel">Cancel</button>' +
              '<button type="submit" class="pdfopen-primary">Open PDF</button>' +
            '</div>' +
          '</form>' +
        '</div>';
      backdrop.querySelector('.pdfopen-file').textContent = fileName || 'this file';
      if (note) backdrop.querySelector('.pdfopen-note').textContent = ' ' + note;

      var form = backdrop.querySelector('form');
      var input = backdrop.querySelector('input');
      var errorEl = backdrop.querySelector('.pdfopen-error');
      var submitBtn = backdrop.querySelector('.pdfopen-primary');
      var cancelBtn = backdrop.querySelector('.pdfopen-cancel');
      var busy = false;

      function close() {
        input.value = '';
        document.removeEventListener('keydown', onKey, true);
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        if (previousFocus && previousFocus.focus) {
          try { previousFocus.focus(); } catch (e) { /* ignore */ }
        }
      }

      function cancel() {
        if (busy) return;
        close();
        var err = new Error('Cancelled');
        err.code = 'cancelled';
        reject(err);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        if (e.key === 'Tab') {
          // keep focus inside the dialog
          var items = [input, cancelBtn, submitBtn];
          var idx = items.indexOf(document.activeElement);
          if (e.shiftKey && idx <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
          else if (!e.shiftKey && idx === items.length - 1) { e.preventDefault(); items[0].focus(); }
        }
      }

      cancelBtn.addEventListener('click', cancel);
      form.addEventListener('submit', function(e) {
        e.preventDefault();
        if (busy) return;
        var pw = input.value;
        if (!pw) { errorEl.textContent = 'Please enter the password.'; input.focus(); return; }
        busy = true;
        submitBtn.disabled = true;
        cancelBtn.disabled = true;
        submitBtn.textContent = 'Checking\u2026';
        errorEl.textContent = '';
        tryPassword(pw).then(function(result) {
          busy = false;
          close();
          resolve(result);
        }, function(err) {
          busy = false;
          submitBtn.disabled = false;
          cancelBtn.disabled = false;
          submitBtn.textContent = 'Open PDF';
          if (err && err.code === 'bad-password') {
            errorEl.textContent = 'That password is incorrect. Please try again.';
            input.select();
            input.focus();
          } else {
            close();
            reject(err);
          }
        });
      });

      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(backdrop);
      input.focus();
    });
  }

  /**
   * Prepare PDF bytes for processing.
   * @param {Uint8Array|ArrayBuffer} input
   * @param {object} [options]
   *   fileName  - shown in the password dialog
   *   note      - extra sentence for the dialog (e.g. "The result won't have a password.")
   *   onStatus  - callback(text) while decrypting
   * @returns {Promise<{bytes: Uint8Array, encryption: 'none'|'restrictions'|'password'}>}
   *   Rejects with err.code 'cancelled' (user closed the dialog) or 'damaged'.
   */
  async function prepare(input, options) {
    options = options || {};
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

    if (!looksEncrypted(bytes)) {
      return { bytes: bytes, encryption: 'none' };
    }

    if (options.onStatus) options.onStatus('Removing PDF restrictions\u2026');
    try {
      var open = await QPDFOptimizer.decrypt(bytes, '');
      return { bytes: open, encryption: 'restrictions' };
    } catch (err) {
      if (err.code !== 'bad-password') throw err;
    }

    var decrypted = await askForPassword(options.fileName, options.note, function(pw) {
      if (options.onStatus) options.onStatus('Decrypting PDF\u2026');
      return QPDFOptimizer.decrypt(bytes, pw);
    });
    return { bytes: decrypted, encryption: 'password' };
  }

  return {
    prepare: prepare,
    looksEncrypted: looksEncrypted,
    askForPassword: askForPassword
  };
})();
