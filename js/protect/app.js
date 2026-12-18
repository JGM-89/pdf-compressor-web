/* ── Protect / Unlock PDF Tool ──────────────────────────────────────── */

(function () {
  'use strict';

  /* ── State ──────────────────────────────────────────────────────── */
  var state = {
    screen: 'drop',
    mode: 'lock',        // 'lock' | 'unlock'
    pdfBytes: null,
    fileName: '',
    fileSize: 0,
    resultBytes: null,
    resultFilename: ''
  };

  /* ── DOM refs ───────────────────────────────────────────────────── */
  var $ = function (id) { return document.getElementById(id); };
  var dropZone  = $('drop-zone');
  var fileInput = $('file-input');

  /* ── Helpers ────────────────────────────────────────────────────── */
  function show(id) {
    document.querySelectorAll('.screen').forEach(function (s) {
      s.classList.remove('active');
    });
    $(id).classList.add('active');
  }

  /* ── Mode toggle ────────────────────────────────────────────────── */
  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.protect-mode-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    // Update drop zone text
    if (mode === 'lock') {
      $('drop-text').textContent = 'Drop a PDF here or click to browse';
      $('drop-hint').textContent = 'Select a PDF to add password protection';
      $('drop-title').textContent = 'Password protect a PDF';
      $('drop-subtitle').textContent = 'Protect a PDF with a password so only authorised users can open it.';
    } else {
      $('drop-text').textContent = 'Drop a password-protected PDF here';
      $('drop-hint').textContent = 'Select an encrypted PDF to remove its password';
      $('drop-title').textContent = 'Remove a password from a PDF';
      $('drop-subtitle').textContent = 'Unlock a password-protected PDF and save it without encryption.';
    }
  }

  /* ── File handling ──────────────────────────────────────────────── */
  function handleFile(file) {
    if (!file || !file.name.toLowerCase().endsWith('.pdf')) {
      if (file) alert('Please choose a PDF file.');
      return;
    }
    if (!Utils.confirmLargePDFWork(file.size, file.name)) return;
    state.fileName = file.name;
    state.fileSize = file.size;

    var reader = new FileReader();
    reader.onload = function (e) {
      var bytes = new Uint8Array(e.target.result);
      if (state.mode === 'lock') {
        prepareLock(bytes);
      } else {
        prepareUnlock(bytes);
      }
    };
    reader.onerror = function () {
      alert('Could not read this file. Please try again.');
    };
    reader.readAsArrayBuffer(file);
  }

  function showBusy(text, pct) {
    show('screen-processing');
    $('process-status').textContent = text;
    $('process-progress-fill').style.width = pct + '%';
    $('process-percent').textContent = pct + '%';
  }

  // Lock: if the PDF is already encrypted, open it first (asking for its
  // password if needed) so it can be re-protected with the new password.
  async function prepareLock(bytes) {
    try {
      if (PDFOpen.looksEncrypted(bytes)) showBusy('Checking existing protection…', 20);
      var opened = await PDFOpen.prepare(bytes, {
        fileName: state.fileName,
        note: 'It will then be re-protected with your new password.'
      });
      state.pdfBytes = opened.bytes;
      showLockScreen();
    } catch (err) {
      if (err.code !== 'cancelled') alert(err.message || 'Could not open this PDF.');
      resetToDrop();
    }
  }

  // Unlock: PDFs that only restrict printing/copying open without a
  // password, so remove their restrictions straight away.
  async function prepareUnlock(bytes) {
    state.pdfBytes = bytes;
    if (!PDFOpen.looksEncrypted(bytes)) {
      alert('This PDF is not password-protected, so there is nothing to unlock.');
      resetToDrop();
      return;
    }
    showBusy('Checking protection…', 20);
    try {
      state.resultBytes = await QPDFOptimizer.decrypt(bytes, '');
      finishUnlock();
    } catch (err) {
      if (err.code === 'bad-password') {
        showUnlockScreen();
      } else {
        alert(err.message || 'Could not open this PDF.');
        resetToDrop();
      }
    }
  }

  function resetToDrop() {
    state.pdfBytes = null;
    state.resultBytes = null;
    fileInput.value = '';
    clearPasswords();
    show('screen-drop');
  }

  function clearPasswords() {
    ['password-field', 'confirm-field', 'unlock-password'].forEach(function (id) {
      var el = $(id);
      if (el) { el.value = ''; el.type = 'password'; }
    });
  }

  /* ── LOCK (add password) ────────────────────────────────────────── */
  function showLockScreen() {
    $('lock-file-name').textContent = state.fileName;
    $('lock-file-meta').textContent = Utils.formatBytes(state.fileSize);
    $('password-field').value = '';
    $('confirm-field').value = '';
    updateStrength('');
    updateLockButton();
    show('screen-lock');
  }

  function updateStrength(pw) {
    var bars = document.querySelectorAll('.strength-bar');
    var label = $('strength-label');

    bars.forEach(function (b) {
      b.className = 'strength-bar';
    });
    label.className = 'strength-label';
    label.textContent = '';

    if (!pw) return;

    var score = 0;
    if (pw.length >= 6) score++;
    if (pw.length >= 10) score++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;

    var level = score <= 1 ? 'weak' : score <= 3 ? 'medium' : 'strong';
    var labels = { weak: 'Weak', medium: 'Okay', strong: 'Strong' };

    for (var i = 0; i < Math.min(score, 3); i++) {
      bars[i].classList.add(level);
    }
    // If weak and has at least 1 char, show first bar
    if (score === 0 && pw.length > 0) {
      bars[0].classList.add('weak');
      level = 'weak';
    }

    label.classList.add(level);
    label.textContent = labels[level];
  }

  function updateLockButton() {
    var pw = $('password-field').value;
    var confirm = $('confirm-field').value;
    var btn = $('btn-lock');

    if (!pw) {
      btn.disabled = true;
      btn.textContent = 'Enter a password';
    } else if (pw !== confirm) {
      btn.disabled = true;
      btn.textContent = 'Passwords don\'t match';
    } else {
      btn.disabled = false;
      btn.textContent = '🔒 Protect PDF';
    }
  }

  async function doLock() {
    var password = $('password-field').value;
    if (!password || password !== $('confirm-field').value) return;

    showBusy('Encrypting PDF with AES-256…', 30);

    try {
      var encrypted = await QPDFOptimizer.encrypt(state.pdfBytes, password, password);

      // Never hand over a file we haven't confirmed is protected: it must
      // refuse to open without a password, and open with the right one.
      showBusy('Verifying protection…', 75);
      var opensWithoutPassword = true;
      try {
        await QPDFOptimizer.decrypt(encrypted, '');
      } catch (e) {
        if (e.code === 'bad-password') opensWithoutPassword = false;
      }
      if (opensWithoutPassword) throw new Error('Verification failed: the output could be opened without a password.');
      await QPDFOptimizer.decrypt(encrypted, password);

      state.resultBytes = encrypted;
      var base = state.fileName.replace(/\.pdf$/i, '');
      state.resultFilename = base + '-protected.pdf';
      clearPasswords();

      showBusy('Done', 100);
      downloadResult();
      showDone('protected');
    } catch (err) {
      state.resultBytes = null;
      alert('Encryption failed: ' + (err.message || err) + '\n\nNo file was saved.');
      show('screen-lock');
    }
  }

  /* ── UNLOCK (remove password) ───────────────────────────────────── */
  function showUnlockScreen() {
    $('unlock-file-name').textContent = state.fileName;
    $('unlock-file-meta').textContent = Utils.formatBytes(state.fileSize);
    $('unlock-password').value = '';
    $('unlock-error').textContent = '';
    show('screen-unlock');
    $('unlock-password').focus();
  }

  async function doUnlock() {
    var password = $('unlock-password').value;
    if (!password) {
      $('unlock-password').focus();
      return;
    }

    var btn = $('btn-unlock');
    btn.disabled = true;
    btn.textContent = 'Unlocking…';
    $('unlock-error').textContent = '';

    try {
      state.resultBytes = await QPDFOptimizer.decrypt(state.pdfBytes, password);
      finishUnlock();
    } catch (err) {
      if (err.code === 'bad-password') {
        $('unlock-error').textContent = 'That password is incorrect. Please try again.';
        $('unlock-password').select();
        $('unlock-password').focus();
      } else {
        alert('Unlock failed: ' + (err.message || err));
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '\uD83D\uDD13 Unlock PDF';
    }
  }

  function finishUnlock() {
    var base = state.fileName.replace(/\.pdf$/i, '');
    state.resultFilename = base + '-unlocked.pdf';
    clearPasswords();
    downloadResult();
    showDone('unlocked');
  }

  /* ── Done screen ────────────────────────────────────────────────── */
  function showDone(action) {
    show('screen-done');
    $('done-action').textContent = action === 'protected' ? 'Protected!' : 'Unlocked!';
    $('done-filename').textContent = state.resultFilename;
    $('done-original-size').textContent = Utils.formatBytes(state.fileSize);
    $('done-output-size').textContent = Utils.formatBytes(state.resultBytes.byteLength);

    $('done-note').textContent = action === 'protected' ?
      'Encrypted with AES-256. Keep your password safe: it cannot be recovered.' :
      'Password removed. Text, links, forms and bookmarks are unchanged.';
    $('done-note').style.display = 'block';
  }

  function downloadResult() {
    if (!state.resultBytes) return;
    var blob = new Blob([state.resultBytes], { type: 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = state.resultFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  /* ── Password visibility toggle ─────────────────────────────────── */
  function toggleVisibility(inputId, btn) {
    var input = $(inputId);
    if (input.type === 'password') {
      input.type = 'text';
      btn.textContent = '🔒';
    } else {
      input.type = 'password';
      btn.textContent = '👁';
    }
  }

  /* ── Event wiring ───────────────────────────────────────────────── */
  function init() {
    // Mode buttons
    document.querySelectorAll('.protect-mode-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { setMode(btn.dataset.mode); });
    });

    // Drop zone
    dropZone.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files[0]) handleFile(e.target.files[0]);
    });
    dropZone.addEventListener('dragover', function (e) {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', function () {
      dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });

    // Lock screen
    $('password-field').addEventListener('input', function () {
      updateStrength(this.value);
      updateLockButton();
    });
    $('confirm-field').addEventListener('input', updateLockButton);
    $('btn-lock').addEventListener('click', doLock);
    $('toggle-pw').addEventListener('click', function () {
      toggleVisibility('password-field', this);
    });
    $('toggle-confirm').addEventListener('click', function () {
      toggleVisibility('confirm-field', this);
    });

    // Unlock screen
    $('btn-unlock').addEventListener('click', doUnlock);
    $('unlock-password').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') doUnlock();
    });
    $('toggle-unlock-pw').addEventListener('click', function () {
      toggleVisibility('unlock-password', this);
    });

    // Back buttons
    $('btn-back-lock').addEventListener('click', resetToDrop);
    $('btn-back-unlock').addEventListener('click', resetToDrop);

    // Done screen
    $('btn-download').addEventListener('click', downloadResult);
    $('btn-another').addEventListener('click', resetToDrop);
  }

  init();
})();
