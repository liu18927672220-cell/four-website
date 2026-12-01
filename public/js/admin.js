// Four admin — confirmations before deleting, image previews (and shrinking) before upload, mobile menu.
(function () {
  'use strict';

  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!window.confirm(form.getAttribute('data-confirm'))) e.preventDefault();
    });
  });

  // Big photos from phones are scaled down before upload (faster, and within the upload limit).
  var MAX_SIDE = 2400;
  var MAX_BYTES = 3.5 * 1024 * 1024;
  function shrink(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || !window.createImageBitmap || !window.DataTransfer) return resolve(file);
      createImageBitmap(file)
        .then(function (bmp) {
          var scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
          if (scale === 1 && file.size <= MAX_BYTES) return resolve(file);
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(bmp.width * scale);
          canvas.height = Math.round(bmp.height * scale);
          canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
          var png = file.type === 'image/png';
          canvas.toBlob(
            function (blob) {
              if (!blob || blob.size >= file.size) return resolve(file);
              resolve(new File([blob], file.name.replace(/\.\w+$/, '') + (png ? '.png' : '.jpg'), { type: blob.type }));
            },
            png ? 'image/png' : 'image/jpeg',
            0.88
          );
        })
        .catch(function () {
          resolve(file);
        });
    });
  }

  document.querySelectorAll('input[type="file"][data-preview]').forEach(function (input) {
    var img = input.parentElement.querySelector('.a-preview');
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file || !/^image\//.test(file.type)) {
        if (img) img.hidden = true;
        return;
      }
      shrink(file).then(function (out) {
        if (out !== file) {
          var dt = new DataTransfer();
          dt.items.add(out);
          input.files = dt.files;
        }
        if (!img) return;
        var url = URL.createObjectURL(out);
        img.onload = function () {
          URL.revokeObjectURL(url);
        };
        img.src = url;
        img.hidden = false;
      });
    });
  });

  // Mobile menu.
  var menuBtn = document.querySelector('[data-admin-menu]');
  var side = document.getElementById('a-side');
  var backdrop = document.querySelector('[data-admin-backdrop]');
  if (menuBtn && side) {
    var setOpen = function (open) {
      document.body.classList.toggle('a-menu-open', open);
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      menuBtn.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
      if (backdrop) backdrop.hidden = !open;
    };
    menuBtn.addEventListener('click', function () {
      setOpen(!document.body.classList.contains('a-menu-open'));
    });
    if (backdrop) backdrop.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('a-menu-open')) {
        setOpen(false);
        menuBtn.focus();
      }
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 860) setOpen(false);
    });
  }

  // Prevent double submits.
  document.querySelectorAll('form.a-form').forEach(function (form) {
    form.addEventListener('submit', function () {
      var btn = form.querySelector('button[type="submit"]');
      if (btn) setTimeout(function () { btn.disabled = true; }, 0);
    });
  });
})();
