const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.disable('x-powered-by');
app.use(cors());

const updatesRoot = path.join(__dirname, 'updates');
if (!fs.existsSync(updatesRoot)) {
  fs.mkdirSync(updatesRoot, { recursive: true });
}

// Bundles immutable hote hain (har update ka naya timestamp folder hota hai)
// Isliye CDN / browser ko 1 saal tak cache karne dein taaki origin server par zero load pade
app.use(
  '/bundles',
  express.static(updatesRoot, {
    maxAge: '365d',
    immutable: true,
    etag: true
  })
);

function toBase64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// RAM Cache: runtimeVersion -> { updateId, manifestJsonString, noUpdateBody }
const manifestCache = new Map();

function getCachedRelease(runtimeVersion) {
  if (manifestCache.has(runtimeVersion)) {
    return manifestCache.get(runtimeVersion);
  }

  const versionDir = path.join(updatesRoot, runtimeVersion);
  if (!fs.existsSync(versionDir)) {
    manifestCache.set(runtimeVersion, null);
    return null;
  }

  const releases = fs
    .readdirSync(versionDir)
    .filter((name) => fs.statSync(path.join(versionDir, name)).isDirectory())
    .sort()
    .reverse();

  const latest = releases[0];
  if (!latest) {
    manifestCache.set(runtimeVersion, null);
    return null;
  }

  const releasePath = path.join(versionDir, latest);
  const metadata = JSON.parse(fs.readFileSync(path.join(releasePath, 'metadata.json'), 'utf8'));
  const expoConfig = JSON.parse(fs.readFileSync(path.join(releasePath, 'expoConfig.json'), 'utf8'));

  const hashHex = crypto.createHash('sha256').update(`${runtimeVersion}-${latest}`).digest('hex');
  const updateId = `${hashHex.slice(0, 8)}-${hashHex.slice(8, 12)}-4${hashHex.slice(13, 16)}-a${hashHex.slice(17, 20)}-${hashHex.slice(20, 32)}`;

  const platforms = {};
  for (const platform of Object.keys(metadata.fileMetadata || {})) {
    const platformMeta = metadata.fileMetadata[platform];
    const baseUrl = `https://api.reskooler.com/bundles/${runtimeVersion}/${latest}`;

    const bundleBuffer = fs.readFileSync(path.join(releasePath, platformMeta.bundle));
    const bundleHash = toBase64Url(crypto.createHash('sha256').update(bundleBuffer).digest());

    const assets = (platformMeta.assets || []).map((asset) => {
      const assetBuffer = fs.readFileSync(path.join(releasePath, asset.path));
      return {
        hash: toBase64Url(crypto.createHash('sha256').update(assetBuffer).digest()),
        key: path.basename(asset.path),
        contentType: asset.ext === 'png' ? 'image/png' : 'application/octet-stream',
        fileExtension: `.${asset.ext}`,
        url: `${baseUrl}/${asset.path}`
      };
    });

    const manifest = {
      id: updateId,
      createdAt: new Date(Number(latest)).toISOString(),
      runtimeVersion,
      launchAsset: {
        hash: bundleHash,
        key: path.basename(platformMeta.bundle),
        contentType: 'application/javascript',
        url: `${baseUrl}/${platformMeta.bundle}`
      },
      assets,
      metadata: {},
      extra: { expoClient: expoConfig }
    };

    platforms[platform] = JSON.stringify(manifest);
  }

  const cachedEntry = { updateId, platforms };
  manifestCache.set(runtimeVersion, cachedEntry);
  return cachedEntry;
}

const NO_UPDATE_BOUNDARY = '----ReskoolerNoUpdateBoundary';
const NO_UPDATE_PAYLOAD =
  `--${NO_UPDATE_BOUNDARY}\r\n` +
  `Content-Disposition: form-data; name="directive"\r\n` +
  `Content-Type: application/json\r\n\r\n` +
  `${JSON.stringify({ type: 'noUpdateAvailable' })}\r\n` +
  `--${NO_UPDATE_BOUNDARY}--\r\n`;

function sendNoUpdate(res) {
  res.setHeader('expo-protocol-version', '1');
  res.setHeader('expo-sfv-version', '0');
  res.setHeader('cache-control', 'private, max-age=0');
  res.setHeader('content-type', `multipart/mixed; boundary=${NO_UPDATE_BOUNDARY}`);
  return res.send(NO_UPDATE_PAYLOAD);
}

app.get('/', (req, res) => {
  res.json({
    status: 'active',
    service: 'Reskooler Custom OTA Server',
    cachedVersions: Array.from(manifestCache.keys())
  });
});

app.get('/api/manifest', (req, res) => {
  const platform = req.headers['expo-platform'] || 'android';
  const runtimeVersion = req.headers['expo-runtime-version'];
  const currentUpdateId = req.headers['expo-current-update-id'];

  if (!runtimeVersion) {
    return res.status(400).json({ error: 'Missing expo-runtime-version header' });
  }

  const release = getCachedRelease(runtimeVersion);
  if (!release || !release.platforms[platform]) {
    return sendNoUpdate(res);
  }

  if (currentUpdateId && currentUpdateId === release.updateId) {
    return sendNoUpdate(res);
  }

  const boundary = '----ReskoolerManifestBoundary';
  res.setHeader('expo-protocol-version', '1');
  res.setHeader('expo-sfv-version', '0');
  res.setHeader('cache-control', 'private, max-age=0');
  res.setHeader('content-type', `multipart/mixed; boundary=${boundary}`);

  return res.send(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="manifest"\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${release.platforms[platform]}\r\n` +
    `--${boundary}--\r\n`
  );
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Reskooler High-Scale OTA Server running on ${PORT}`));