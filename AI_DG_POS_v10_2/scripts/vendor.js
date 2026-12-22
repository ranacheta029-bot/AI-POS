'use strict';
// Copies the browser builds of third-party libraries into public/vendor (run after npm install).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'public', 'vendor');
const licences = path.join(out, 'licenses');
fs.mkdirSync(licences, { recursive: true });
const files = [
  ['node_modules/jsbarcode/dist/JsBarcode.all.min.js', 'JsBarcode.all.min.js', 'node_modules/jsbarcode/LICENSE', 'jsbarcode.LICENSE.txt'],
  ['node_modules/html5-qrcode/html5-qrcode.min.js', 'html5-qrcode.min.js', 'node_modules/html5-qrcode/LICENSE', 'html5-qrcode.LICENSE.txt'],
];
for (const [src, dst, lic, licDst] of files) {
  fs.copyFileSync(path.join(root, src), path.join(out, dst));
  if (fs.existsSync(path.join(root, lic))) fs.copyFileSync(path.join(root, lic), path.join(licences, licDst));
  console.log(`vendored ${dst} (${fs.statSync(path.join(out, dst)).size} bytes)`);
}
