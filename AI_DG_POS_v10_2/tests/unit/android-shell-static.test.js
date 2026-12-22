'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('Android app bundles and opens the offline POS assets', () => {
  const java = read('android/app/src/main/java/com/abdullahmobilehub/aidgpos/MainActivity.java');
  const gradle = read('android/app/build.gradle');
  const workflow = read('.github/workflows/android-apk.yml');
  assert.match(java, /WebViewAssetLoader/);
  assert.match(java, /appassets\.androidplatform\.net/);
  assert.match(java, /assets\/www\/index\.html/);
  assert.match(gradle, /androidx\.webkit:webkit/);
  assert.doesNotMatch(gradle, /SHOP_ORIGIN/);
  assert.doesNotMatch(workflow, /secrets\.SHOP_ORIGIN/);
  assert.ok(fs.existsSync(path.join(root, 'android/app/src/main/assets/www/index.html')));
  assert.ok(fs.existsSync(path.join(root, 'android/app/src/main/assets/www/js/bridge-core.js')));
});

test('Android WebView restricts file access and mixed content and grants camera only to app origin', () => {
  const java = read('android/app/src/main/java/com/abdullahmobilehub/aidgpos/MainActivity.java');
  assert.match(java, /setAllowFileAccess\(false\)/);
  assert.match(java, /setAllowContentAccess\(false\)/);
  assert.match(java, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(java, /request\.deny\(\)/);
  assert.match(java, /APP_HOST\.equalsIgnoreCase\(origin\.getHost\(\)\)/);
  assert.match(java, /RESOURCE_VIDEO_CAPTURE/);
});

test('Android manifest forbids cleartext network traffic and includes the app icon', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(manifest, /@mipmap\/ic_launcher/);
});
